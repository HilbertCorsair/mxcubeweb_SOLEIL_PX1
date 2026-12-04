import logging
from typing import ClassVar

# mxcubecore puts mxcubecore.HardwareObjects on sys.path, so a configuration
# may load the class as DataViewer.DataViewer or by its full name: two
# distinct classes for isinstance. Both are supported.
import DataViewer
from mxcubecore.BaseHardwareObjects import HardwareObjectState
from mxcubecore.HardwareObjects import DataViewer as data_viewer_module

from mxcubeweb.core.adapter.adapter_base import AdapterBase


class DataViewerAdapter(AdapterBase):
    """Forwards the data viewer's live announcements to the clients.

    The frames themselves are served by the ``dataviewer`` blueprint
    (mxcubeweb/routes/dataviewer.py): binary bodies and dataset paths do not
    fit the adapter resource handler.
    """

    SUPPORTED_TYPES: ClassVar[list[object]] = list(
        {DataViewer.DataViewer, data_viewer_module.DataViewer}
    )

    def __init__(self, ho, *args):
        super().__init__(ho, *args)
        try:
            ho.connect("liveFrame", self._live_frame)
        except Exception:
            msg = "Could not initialize DataViewerAdapter"
            logging.getLogger("MX3.HWR").exception(msg)
            self._available = False

    def _live_frame(self, announcement):
        """A data file was written: ``{master, data_file, first, last}``."""
        self.app.server.emit("data_viewer_live", announcement, namespace="/hwr")

    def state(self):
        return HardwareObjectState.READY.name
