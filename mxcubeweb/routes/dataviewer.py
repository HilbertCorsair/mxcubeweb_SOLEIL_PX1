"""Data viewer tab: whole frames (or sums of frames), crops and statistics.

``/image`` answers the whole frame at full resolution, packed by the data
viewer (uint32 by byte plane, gzip; see dataviewer/nxmx.py ``pack``) with
``X-Shape: rows,cols``. ``/roi`` answers little-endian float32 with
``X-Shape`` and ``X-Origin: x0,y0``; masked pixels are NaN. Decoding happens
in the data viewer's worker processes (HWR.beamline.data_viewer), never here.
See docs/source/config/data_viewer.md for the endpoints and their answers.
"""

import logging
import os

import gevent
import gevent.local
from flask import Blueprint, Response, jsonify, request
from mxcubecore import HardwareRepository as HWR
from mxcubecore.HardwareObjects.dataviewer.pool import WorkerError


def _viewer():
    return getattr(HWR.beamline, "data_viewer", None)


def _session_dir():
    try:
        return HWR.beamline.session.get_base_image_directory()
    except Exception:  # noqa: BLE001  no session yet: only the configured roots
        return None


def _error(status, message):
    resp = jsonify({"detail": message})
    resp.status_code = status
    return resp


def init_route(app, server, url_prefix):  # noqa: ARG001
    bp = Blueprint("dataviewer", __name__, url_prefix=url_prefix)

    def run(name, *args, then=None):
        """Call a worker function on the dataset in ?path=, mapping errors to HTTP.

        ``then(viewer, path)`` runs in the background after a successful call.
        """
        viewer = _viewer()
        if viewer is None:
            return None, _error(503, "no data_viewer configured on this beamline")
        try:
            path = viewer.resolve(request.args.get("path", ""), [_session_dir()])
        except PermissionError as ex:
            return None, _error(403, str(ex))
        if not os.path.isfile(path):
            return None, _error(404, f"{path} not found")
        # The user is authenticated by now. When sessions are per greenlet
        # (threading.local is gevent-patched, e.g. by a hardware object that
        # calls a full gevent.monkey.patch_all()), each waiting request would
        # hold its own user-database connection until served, and a burst of
        # image requests exhausts the pool for the whole server. Hand it back
        # before waiting on the decoding workers. A shared session (unpatched)
        # holds a single connection and must not be closed under other requests.
        registry = getattr(server.db_session, "registry", None)
        if isinstance(getattr(registry, "registry", None), gevent.local.local):
            server.db_session.remove()
        try:
            result = viewer.call(name, path, *args)
        except WorkerError as ex:
            status = (
                416 if str(ex).startswith(("IndexError", "ValueError: ROI")) else 422
            )
            return None, _error(status, str(ex))
        if then is not None:
            gevent.spawn(then, viewer, path)
        return result, None

    def frame_args():
        return request.args.get("frame", 1, int), request.args.get("count", 1, int)

    def pixels(result, **headers):
        rows, cols = result["shape"]
        return Response(
            result["data"],
            mimetype="application/octet-stream",
            headers={
                "X-Shape": f"{rows},{cols}",
                # a frame never changes once written
                "Cache-Control": "private, max-age=600",
                **headers,
            },
        )

    @bp.route("/meta", methods=["GET"])
    @server.restrict
    def meta():
        """Description of a dataset.

        :query path: master file of the dataset (``*_master.h5``)
        :>json nx, ny: detector size in pixels (columns, rows)
        :>json nframes: number of frames
        :>json pixel_size: mm
        :>json beam_x, beam_y: beam centre in pixels
        :>json distance: detector distance in mm
        :>json wavelength: Å
        :>json saturation: counts at or above this are overloaded (per frame)
        :>json omega_start, omega_step: degrees, or null
        :>json detector: detector description, or null
        :status 200: the description
        :status 403: the dataset is outside the data directories
        :status 404: no such file
        :status 422: the file could not be read (message in ``detail``)
        :status 503: no data viewer on this beamline
        """
        result, err = run("meta")
        return err if err is not None else jsonify(result)

    @bp.route("/image", methods=["GET"])
    @server.restrict
    def image():
        """A frame, or a sum of frames, at full resolution.

        The body is the image as uint32 little-endian pixels stored by byte
        plane: the lowest byte of every pixel, then the second bytes, and so
        on. It is sent gzip-compressed (``Content-Encoding: gzip``), which the
        browser undoes. Masked pixels (detector gaps) are 0xFFFFFFFF.

        :query path: master file of the dataset (``*_master.h5``)
        :query frame: first frame of the sum, from 1 (default 1)
        :query count: number of frames summed (default 1)
        :query ahead: ``0`` not to prepare the next sum (used while following
            a collection, when the next frames are not written yet)
        :resheader X-Shape: ``rows,cols``
        :resheader X-Encoding: ``u4-planes``
        :status 200: the packed image
        :status 403: the dataset is outside the data directories
        :status 404: no such file
        :status 416: frame beyond the dataset
        :status 422: the file could not be read (message in ``detail``)
        :status 503: no data viewer on this beamline
        """
        frame, count = frame_args()

        def next_sum(viewer, path):
            """Stepping on through the dataset is the usual next move: be ready.
            Not while the page follows a collection (?ahead=0): those frames are
            not written yet, and the live feed prepares the newest ones itself.
            """
            try:
                viewer.call("warm", path, frame + count, count)
            except Exception as ex:  # noqa: BLE001  past the last frame, or busy
                logging.getLogger("HWR").debug("data viewer: no head start (%s)", ex)

        ahead = request.args.get("ahead", "1") != "0"
        result, err = run("image", frame, count, then=next_sum if ahead else None)
        if err is not None:
            return err
        return pixels(result, **{"Content-Encoding": "gzip", "X-Encoding": "u4-planes"})

    @bp.route("/roi", methods=["GET"])
    @server.restrict
    def roi():
        """Pixels of an area, as float32 little-endian; masked pixels are NaN.

        The area is clipped to the detector.

        :query path: master file of the dataset (``*_master.h5``)
        :query frame: first frame of the sum, from 1 (default 1)
        :query count: number of frames summed (default 1)
        :query x, y: top left corner of the area, in pixels
        :query w, h: size of the area in pixels (default 32)
        :resheader X-Shape: ``rows,cols`` of the clipped area
        :resheader X-Origin: ``x,y`` of its top left corner
        :status 200: the pixels
        :status 403: the dataset is outside the data directories
        :status 404: no such file
        :status 416: frame beyond the dataset, or area outside the detector
        :status 422: the file could not be read (message in ``detail``)
        :status 503: no data viewer on this beamline
        """
        a = request.args
        result, err = run(
            "roi",
            *frame_args(),
            a.get("x", 0, int),
            a.get("y", 0, int),
            a.get("w", 32, int),
            a.get("h", 32, int),
        )
        if err is not None:
            return err
        x0, y0 = result["origin"]
        return pixels(result, **{"X-Origin": f"{x0},{y0}"})

    @bp.route("/histogram", methods=["GET"])
    @server.restrict
    def histogram():
        """Histogram of the valid, non-zero pixels, and percentiles.

        :query path: master file of the dataset (``*_master.h5``)
        :query frame: first frame of the sum, from 1 (default 1)
        :query count: number of frames summed (default 1)
        :>json edges: log-spaced bin edges (129)
        :>json counts: pixels per bin (128)
        :>json p: ``p50``, ``p90``, ``p99`` and ``p999`` percentiles
        :>json max: largest value
        :status 200: the histogram
        :status 403: the dataset is outside the data directories
        :status 404: no such file
        :status 416: frame beyond the dataset
        :status 422: the file could not be read (message in ``detail``)
        :status 503: no data viewer on this beamline
        """
        result, err = run("histogram", *frame_args())
        return err if err is not None else jsonify(result)

    @bp.route("/spots", methods=["GET"])
    @server.restrict
    def spots():
        """Spot positions for display (local maxima above the background).

        :query path: master file of the dataset (``*_master.h5``)
        :query frame: first frame of the sum, from 1 (default 1)
        :query count: number of frames summed (default 1)
        :>jsonarr x, y: pixel of the maximum
        :>jsonarr counts: its value
        :>jsonarr snr: signal over local noise
        :status 200: up to 500 spots, strongest first
        :status 403: the dataset is outside the data directories
        :status 404: no such file
        :status 416: frame beyond the dataset
        :status 422: the file could not be read (message in ``detail``)
        :status 503: no data viewer on this beamline
        """
        result, err = run("spots", *frame_args())
        return err if err is not None else jsonify(result)

    @bp.route("/datasets", methods=["GET"])
    @server.restrict
    def datasets():
        """Datasets under the session directory, or under ``directory``.

        :query directory: a directory under the data directories (default: the
            session's image directory); searched three levels deep
        :>jsonarr path: master file
        :>jsonarr name: dataset name (file name without ``_master.h5``)
        :>jsonarr dir: its directory
        :>jsonarr mtime: modification time, seconds since the epoch (UTC)
        :status 200: the datasets, newest first
        :status 403: the directory is outside the data directories
        :status 503: no data viewer on this beamline
        """
        viewer = _viewer()
        if viewer is None:
            return _error(503, "no data_viewer configured on this beamline")
        session_dir = _session_dir()
        try:
            directory = viewer.resolve(
                request.args.get("directory") or session_dir or "", [session_dir]
            )
        except PermissionError as ex:
            return _error(403, str(ex))
        if not os.path.isdir(directory):
            return jsonify([])
        return jsonify(viewer.datasets(directory))

    @bp.route("/live", methods=["GET"])
    @server.restrict
    def live():
        """The last data file announced during a collection, or null.

        Later announcements are sent as the ``data_viewer_live`` socket.io event
        (namespace ``/hwr``), with the same content.

        :>json master: master file of the dataset being collected
        :>json data_file: the data file just written
        :>json first, last: the frames it holds
        :status 200: the announcement, or null before the first one
        """
        viewer = _viewer()
        return jsonify(viewer.last_live if viewer else None)

    return bp
