import atexit
import logging
import os
import signal
import socket
import traceback
from urllib.parse import urlsplit

import flask_security
import gevent
import werkzeug
from flask import (
    Flask,
    request,
)
from flask_socketio import SocketIO
from spectree import SpecTree
from werkzeug.middleware.proxy_fix import ProxyFix

from mxcubeweb.core.components.user.database import (
    UserDatastore,
    init_db,
)
from mxcubeweb.core.models.usermodels import (
    Message,
    Role,
    User,
)
from mxcubeweb.core.util import networkutils


class Server:
    init_event = gevent.event.Event()
    flask = None
    security = None
    api = None
    user_datastore = None
    db_session = None
    flask_socketio = None

    def __init__(self):
        msg = "Server is to be used as a pure static class, don't instantiate."
        raise NotImplementedError(msg)

    @staticmethod
    def exception_handler(e):
        err_msg = "Uncaught exception while calling %s" % request.path
        logging.getLogger("exceptions").exception(err_msg)
        return err_msg + ": " + traceback.format_exc(), 409

    @staticmethod
    def kill_processes():
        # Killing the processes causes pytest to fail because
        # of non-zero exit code, so we don't kill the processes
        # when running the tests
        if not Server.flask.testing:
            with open("/tmp/mxcube.pid") as f:
                pid_list = f.read().strip()
                pid_list = pid_list.split(" ")
                pid_list.reverse()

            with open("/tmp/mxcube.pid", "w") as f:
                f.write("")

            for pid in pid_list:
                os.kill(int(pid), signal.SIGKILL)

    @staticmethod
    def _socket_origins(allowed):
        """The socket.io origin check for ALLOWED_CORS_ORIGINS.

        engineio accepts every origin for an empty list, but a non-empty list
        accepts only the origins in it, not even the page's own: listing the
        vite dev server (:5173) silently refuses the socket of the UI that
        Flask or nginx serves from the same host, and that page then never
        gets a live update (no timers, zoom, light, queue state).

        So an origin is also accepted when its host is the host of a listed
        origin, or this machine, whatever its port or scheme. "This machine"
        includes any DNS alias resolving to one of its addresses, such as the
        name the TLS proxy serves the page under.
        """
        if not allowed:
            return allowed

        allowed = [allowed] if isinstance(allowed, str) else list(allowed)
        if "*" in allowed:
            return "*"

        hosts = {urlsplit(origin).hostname for origin in allowed} - {None}
        addresses = {"127.0.0.1"}
        try:
            fqdn = socket.getfqdn()
            hosts.update({socket.gethostname(), fqdn})
            for name in (socket.gethostname(), fqdn):
                addresses.update(socket.gethostbyname_ex(name)[2])
        except OSError:
            pass
        hosts = {host.lower() for host in hosts if host} | addresses

        logging.getLogger("HWR").info(
            "socket.io accepts origins %s and any port on %s",
            allowed,
            sorted(hosts),
        )

        resolved = {}  # host -> accepted; DNS is asked once per host

        def accept(origin):
            if origin in allowed:
                return True
            host = (urlsplit(origin or "").hostname or "").lower()
            if not host:
                return False
            if host in hosts:
                return True
            if host not in resolved:
                try:
                    ips = set(socket.gethostbyname_ex(host)[2])
                except OSError:
                    ips = set()
                resolved[host] = bool(ips & addresses)
                if not resolved[host]:
                    logging.getLogger("HWR").warning(
                        "socket.io refuses origin %s (add it to"
                        " ALLOWED_CORS_ORIGINS)",
                        origin,
                    )
            return resolved[host]

        return accept

    @staticmethod
    def _static_dir(cmdline_options):
        """The directory holding the built UI that Flask serves.

        `--static-folder` wins, as the docs and mxgo.sh promise; it used to be
        ignored in favour of the package's own `ui/`, so a build in `ui/build`
        was never served and only a dev server could show the app. The package
        directory stays as the fallback for an installed mxcubeweb.
        """
        candidates = [
            getattr(cmdline_options, "static_folder", "") or "",
            os.path.join(os.path.dirname(__file__), "ui"),
        ]
        for path in candidates:
            if path and os.path.isfile(os.path.join(path, "index.html")):
                logging.getLogger("HWR").info("Serving the UI from %s", path)
                return path

        chosen = candidates[0] or candidates[1]
        logging.getLogger("HWR").warning(
            "No index.html in %s: the browser will get 404s for the page itself."
            " Build the UI (cd ui && pnpm install && pnpm build) and point"
            " --static-folder at the result.",
            " or ".join(p for p in candidates if p),
        )
        return chosen

    @staticmethod
    def init(cmdline_options, cfg):
        template_dir = os.path.join(os.path.dirname(__file__), "templates")
        static_dir = Server._static_dir(cmdline_options)

        Server.flask = Flask(
            __name__,
            static_folder=static_dir,
            static_url_path="",
            template_folder=template_dir,
        )
        Server.flask.wsgi_app = ProxyFix(Server.flask.wsgi_app)
        Server.flask.config.from_object(cfg.flask)
        Server.flask.register_error_handler(Exception, Server.exception_handler)

        db_session = init_db(cfg.flask.USER_DB_PATH)
        Server.user_datastore = UserDatastore(
            db_session, User, Role, message_model=Message
        )

        Server.db_session = db_session

        Server.flask_socketio = SocketIO(
            manage_session=False,
            cors_allowed_origins=Server._socket_origins(cfg.flask.ALLOWED_CORS_ORIGINS),
        )
        Server.flask_socketio.init_app(Server.flask)

        Server.api = SpecTree(
            "flask",
            app=Server.flask,
            title="MXCuBE Web api",
            version="v1.0",
            annotations=True,
        )
        Server.validate = Server.api.validate

        # the following test prevents Flask from initializing twice
        # (because of the Reloader)
        if not Server.flask.debug or os.environ.get("WERKZEUG_RUN_MAIN") == "true":
            atexit.register(Server.kill_processes)

            with open("/tmp/mxcube.pid", "w") as f:
                f.write(str(os.getpid()) + " ")

            # Make the valid_login_only decorator available on server object
            Server.restrict = staticmethod(networkutils.auth_required)
            Server.require_control = staticmethod(networkutils.require_control)
            Server.ws_restrict = staticmethod(networkutils.ws_valid_login_only)
            Server.route = staticmethod(Server.flask.route)

    def _register_route(init_blueprint_fn, app, url_prefix):
        bp = init_blueprint_fn(app, Server, url_prefix)

        Server.flask.register_blueprint(bp)

        for key, function in Server.flask.view_functions.items():
            if key.startswith(bp.name) and not hasattr(function, "tags"):
                function.tags = [bp.name.title().replace("_", " ")]

    @staticmethod
    def register_routes(mxcube):
        Server.security = flask_security.Security(
            Server.flask, Server.user_datastore, register_blueprint=False
        )

        from mxcubeweb.routes.beamline import init_route as init_beamline_route
        from mxcubeweb.routes.dataviewer import init_route as init_dataviewer_route
        from mxcubeweb.routes.detector import init_route as init_detector_route
        from mxcubeweb.routes.diffractometer import (
            init_route as init_diffractometer_route,
        )
        from mxcubeweb.routes.harvester import init_route as init_harvester_route
        from mxcubeweb.routes.lims import init_route as init_lims_route
        from mxcubeweb.routes.log import init_route as init_log_route
        from mxcubeweb.routes.login import init_route as init_login_route
        from mxcubeweb.routes.main import init_route as init_main_route
        from mxcubeweb.routes.mockups import init_route as init_mockups_route
        from mxcubeweb.routes.queue import init_route as init_queue_route
        from mxcubeweb.routes.ra import init_route as init_ra_route
        from mxcubeweb.routes.reconstruction import (
            init_route as init_reconstruction_route,
        )
        from mxcubeweb.routes.samplecentring import init_route as init_sampleview_route
        from mxcubeweb.routes.samplechanger import (
            init_route as init_samplechanger_route,
        )
        from mxcubeweb.routes.workflow import init_route as init_workflow_route

        url_root_prefix = "/mxcube/api/v0.1"

        Server._register_route(
            init_beamline_route, mxcube, f"{url_root_prefix}/beamline"
        )

        Server._register_route(
            init_detector_route, mxcube, f"{url_root_prefix}/detector"
        )

        Server._register_route(
            init_dataviewer_route, mxcube, f"{url_root_prefix}/dataviewer"
        )

        Server._register_route(
            init_diffractometer_route,
            mxcube,
            f"{url_root_prefix}/diffractometer",
        )

        Server._register_route(init_lims_route, mxcube, f"{url_root_prefix}/lims")

        Server._register_route(init_log_route, mxcube, f"{url_root_prefix}/log")

        Server._register_route(init_login_route, mxcube, f"{url_root_prefix}/login")

        Server._register_route(init_main_route, mxcube, f"{url_root_prefix}")

        Server._register_route(init_mockups_route, mxcube, f"{url_root_prefix}/mockups")

        Server._register_route(init_queue_route, mxcube, f"{url_root_prefix}/queue")

        Server._register_route(init_ra_route, mxcube, f"{url_root_prefix}/ra")

        Server._register_route(
            init_reconstruction_route, mxcube, f"{url_root_prefix}/reconstruction"
        )

        Server._register_route(
            init_sampleview_route,
            mxcube,
            f"{url_root_prefix}/sampleview",
        )

        Server._register_route(
            init_samplechanger_route,
            mxcube,
            f"{url_root_prefix}/sample_changer",
        )

        Server._register_route(
            init_workflow_route, mxcube, f"{url_root_prefix}/workflow"
        )

        Server._register_route(
            init_harvester_route, mxcube, f"{url_root_prefix}/harvester"
        )

        Server.security = flask_security.Security(Server.flask, Server.user_datastore)

    @staticmethod
    def emit(*args, **kwargs):
        Server.flask_socketio.emit(*args, **kwargs)

    @staticmethod
    def run(cfg):
        if cfg.flask.CERT == "SIGNED" and cfg.flask.CERT_PEM and cfg.flask.CERT_KEY:
            ssl_context = werkzeug.serving.load_ssl_context(
                cfg.flask.CERT_PEM, cfg.flask.CERT_KEY
            )
        elif cfg.flask.CERT == "ADHOC":
            ssl_context = werkzeug.serving.load_ssl_context(
                *werkzeug.serving.make_ssl_devcert("/tmp/")
            )
        else:
            ssl_context = None

        if ssl_context:
            Server.flask_socketio.run(
                Server.flask,
                ssl_context=ssl_context,
                host="0.0.0.0",
                port=8081,
            )
        else:
            Server.flask_socketio.run(Server.flask, host="0.0.0.0", port=8081)
