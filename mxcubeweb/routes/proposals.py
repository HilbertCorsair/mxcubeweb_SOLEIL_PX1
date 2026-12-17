"""Proposal Registry: the proposals allowed to log in, for the beamline staff.

The database is the one read at login (``proposal_db`` of the session object,
see mxcubecore's scripts/proposal_db.py).
"""

import logging

from flask import Blueprint, jsonify, make_response, request
from flask_login import current_user
from mxcubecore import HardwareRepository as HWR


def init_route(app, server, url_prefix):  # noqa: ARG001
    bp = Blueprint("proposals", __name__, url_prefix=url_prefix)

    def answer(use):
        """The answer of ``use(proposal_db)``, to the staff only."""
        if not current_user.has_role("staff"):
            return make_response("Reserved to beamline staff", 403)

        proposal_db = getattr(HWR.beamline.session, "proposal_db", None)
        if proposal_db is None:
            return make_response("No proposal database on this beamline", 503)

        try:
            return use(proposal_db)
        except ValueError as ex:
            return make_response(str(ex), 400)
        except Exception as ex:  # noqa: BLE001  Redis down: the menu says so
            logging.getLogger("MX3.HWR").warning("Proposal database: %s", ex)
            return make_response("The proposal database cannot be reached", 503)

    @bp.route("/", methods=["GET"])
    @server.restrict
    def list_proposals():
        """All the proposals, the latest activation first."""
        return answer(lambda db: jsonify({"proposals": db.list_proposals()}))

    @bp.route("/", methods=["POST"])
    @server.restrict
    def add_proposal():
        """Enable a proposal for 24 h from a date and time."""
        data = request.get_json()
        values = [
            str(data.get(name, "")).strip()
            for name in ("proposal_number", "date", "time")
        ]

        def add(db):
            db.enable_proposal(*values)
            logging.getLogger("MX3.HWR").info(
                "Proposal %s enabled from %s %s by %s", *values, current_user.username
            )
            return make_response("", 200)

        return answer(add)

    return bp
