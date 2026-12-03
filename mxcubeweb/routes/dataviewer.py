"""Data tab: EIGER frames as raw float32 tiles, crops and statistics.

Pixel endpoints answer ``application/octet-stream`` little-endian float32 with
the layout in headers: ``X-Shape: rows,cols``, ``X-Origin: x0,y0`` and
``X-Bin`` (pixels per value). Masked pixels are NaN. Decoding happens in the
data viewer's worker processes (HWR.beamline.data_viewer), never here.
"""
import os

import gevent.local
from flask import Blueprint, Response, jsonify, request
from mxcubecore import HardwareRepository as HWR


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

    def run(name, *args):
        """Call a worker function on the dataset in ?path=, mapping errors to HTTP."""
        from mxcubecore.HardwareObjects.SOLEIL.PX1.dataviewer.pool import WorkerError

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
        # (threading.local is gevent-patched: PX1 hardware objects call a full
        # gevent.monkey.patch_all()), each waiting request would hold its own
        # user-database connection until served, and the Data tab's bursts of
        # tile requests exhaust the pool for the whole server. Hand it back
        # before waiting on the decoding workers. A shared session (unpatched)
        # holds a single connection and must not be closed under other requests.
        registry = getattr(server.db_session, "registry", None)
        if isinstance(getattr(registry, "registry", None), gevent.local.local):
            server.db_session.remove()
        try:
            return viewer.call(name, path, *args), None
        except WorkerError as ex:
            status = 416 if str(ex).startswith(("IndexError", "ValueError: ROI")) else 422
            return None, _error(status, str(ex))

    def frame_args():
        return request.args.get("frame", 1, int), request.args.get("count", 1, int)

    def pixels(result):
        rows, cols = result["shape"]
        x0, y0 = result["origin"]
        return Response(
            result["data"],
            mimetype="application/octet-stream",
            headers={
                "X-Shape": f"{rows},{cols}",
                "X-Origin": f"{x0},{y0}",
                "X-Bin": str(result["factor"]),
                # a frame never changes once written
                "Cache-Control": "private, max-age=600",
            },
        )

    @bp.route("/meta", methods=["GET"])
    @server.restrict
    def meta():
        result, err = run("meta")
        return err if err is not None else jsonify(result)

    @bp.route("/tile", methods=["GET"])
    @server.restrict
    def tile():
        a = request.args
        result, err = run(
            "tile", *frame_args(), a.get("factor", 1, int),
            a.get("x", 0, int), a.get("y", 0, int), a.get("w", 256, int), a.get("h", 256, int),
        )
        return err if err is not None else pixels(result)

    @bp.route("/roi", methods=["GET"])
    @server.restrict
    def roi():
        a = request.args
        result, err = run(
            "roi", *frame_args(),
            a.get("x", 0, int), a.get("y", 0, int), a.get("w", 32, int), a.get("h", 32, int),
        )
        return err if err is not None else pixels(result)

    @bp.route("/histogram", methods=["GET"])
    @server.restrict
    def histogram():
        result, err = run("histogram", *frame_args())
        return err if err is not None else jsonify(result)

    @bp.route("/spots", methods=["GET"])
    @server.restrict
    def spots():
        result, err = run("spots", *frame_args())
        return err if err is not None else jsonify(result)

    @bp.route("/datasets", methods=["GET"])
    @server.restrict
    def datasets():
        """Master files of the session (or of ?directory= under a data root)."""
        viewer = _viewer()
        if viewer is None:
            return _error(503, "no data_viewer configured on this beamline")
        session_dir = _session_dir()
        try:
            directory = viewer.resolve(request.args.get("directory") or session_dir or "", [session_dir])
        except PermissionError as ex:
            return _error(403, str(ex))
        if not os.path.isdir(directory):
            return jsonify([])
        return jsonify(viewer.datasets(directory))

    @bp.route("/live", methods=["GET"])
    @server.restrict
    def live():
        """The last data file announced by the detector (null before the first)."""
        viewer = _viewer()
        return jsonify(viewer.last_live if viewer else None)

    return bp
