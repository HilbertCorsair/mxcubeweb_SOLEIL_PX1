"""Virtual reconstruction tab: the 3D model of the mounted sample.

``/model`` answers one binary body: the length of the header (uint32, little
endian), the header (json) and the voxels, laid out as told by ``pack`` in
mxcubecore's SOLEIL/PX1/reconstruction_worker.py. 204 while there is no model.
"""

import logging
import struct

from flask import Blueprint, Response, jsonify
from mxcubecore import HardwareRepository as HWR


def get_reconstruction():
    """The object that keeps the model, None where there is none."""
    return getattr(HWR.beamline.diffractometer, "reconstruction", None)


def init_route(app, server, url_prefix):  # noqa: ARG001
    bp = Blueprint("reconstruction", __name__, url_prefix=url_prefix)

    @bp.route("/model", methods=["GET"])
    @server.restrict
    def model():
        reconstruction = get_reconstruction()
        if reconstruction is None:
            return jsonify(detail="No reconstruction on this beamline"), 503
        try:
            found = reconstruction.model()
        except Exception as ex:  # noqa: BLE001  Redis down: the tab says so
            logging.getLogger("MX3.HWR").warning("No 3D model: %s", ex)
            return jsonify(detail=f"The model cannot be read: {ex}"), 503
        if found is None:
            return "", 204
        header, voxels = found
        return Response(
            struct.pack("<I", len(header)) + header + voxels,
            mimetype="application/octet-stream",
            headers={"Cache-Control": "no-store"},
        )

    return bp
