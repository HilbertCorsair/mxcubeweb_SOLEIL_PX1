********************
Data viewer REST API
********************

Frames, sums of frames and statistics of collected datasets, for the
*Data vis.* tab (see :doc:`../config/data_viewer`).
Binary answers carry their shape in the ``X-Shape`` header (``rows,cols``).

.. autoflask:: mxcubeweb:mxcube.server.flask
    :blueprints: dataviewer
