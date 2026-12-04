# Data viewer (Data vis. tab)

The *Data vis.* tab shows collected diffraction images:
whole detector frames at full resolution, sums of frames,
the colour levels, the resolution rings and the beam centre,
and a 3D view of any area of the detector.
During a collection it can follow the detector and show each new image.

The tab is served by mxcubeweb; the images are read and prepared by the
`DataViewer` hardware object of mxcubecore.
How the two work together, the supported data format and every option are described in
[the mxcubecore documentation](https://mxcubecore.readthedocs.io/en/latest/dev/data_viewer.html).

## Enabling the tab, step by step

1. Install the optional dependencies of mxcubecore in the environment running
   `mxcubeweb-server`:

   ```shell
   pip install "mxcubecore[dataviewer]"
   ```

1. Add a configuration file for the hardware object to the hardware repository
   directory, for example `data_viewer.yaml`:

   ```yaml
   %YAML 1.2
   ---
   class: mxcubecore.HardwareObjects.DataViewer.DataViewer
   configuration:
     data_roots:
       - /data/visitor
     workers: 2
     decode_processes: 3
     follow_collect: true
   ```

   The datasets of the current session (its image directory) can always be opened.
   `data_roots` adds other directories.
   `follow_collect` makes the tab follow the collections run from MXCuBE;
   a Redis feed from the detector side can be used too (see the mxcubecore page).

1. Add the role `data_viewer` to the beamline configuration, after `collect`:

   ```yaml
   objects:
     !!omap
     # ...
     - collect: mxcollect.yaml
     - data_viewer: data_viewer.yaml
   ```

1. Restart `mxcubeweb-server`. The log lists the adapter:
   `data_viewer | DataViewerAdapter | ...`.
   The navigation bar now has a *Data vis.* link (address `/data`).
   Without the `data_viewer` role the link is not shown.

The demo configuration (`demo/` and `demo.yaml/`) has the viewer enabled on the demo
session directory (`/tmp`). To try it, make a small synthetic dataset there:

```shell
python -m mxcubecore.HardwareObjects.dataviewer.synth /tmp/viewer-test
```

## Using the tab

### Choosing data

The left column lists the datasets of the session, newest first, grouped by folder.
The dataset being collected is marked.
The address of the page records what is shown, so it can be shared or bookmarked:

| Parameter | Meaning                                                                         |
| --------- | ------------------------------------------------------------------------------- |
| `path`    | master file of the dataset                                                      |
| `frame`   | first frame of the image (default 1)                                            |
| `sum`     | number of frames summed (default 10)                                            |
| `peak`    | selected area, `x,y,w,h` in pixels                                              |
| `root`    | directory to list instead of the session directory (under the data directories) |

### Frames and sums

The timeline under the image steps through the dataset.
The image is the **sum** of several frames, 10 by default, which brings out weak spots.
The sum can be set to 1, 2, 5, 10 or 20 frames.

- `←` / `→` (or `Page Up` / `Page Down`): previous / next image; with `Shift`, 10 frames.
- *Play* steps through the dataset.
- *Follow live*: while a collection runs, jump to each new image as the detector
  writes it. The image is the sum ending on the newest frame.

Each image arrives complete, at full resolution. The previous image stays on screen
until the next one is ready, with a small "loading" badge.

### Mouse

| Action                       | Effect                                                      |
| ---------------------------- | ----------------------------------------------------------- |
| drag                         | select an area (up to 256×256 pixels) for the 3D view       |
| click                        | select a small area on the nearest spot (size: *Click box*) |
| drag inside the area         | move it                                                     |
| drag a corner of the area    | resize it                                                   |
| `Shift`+drag, or middle drag | pan                                                         |
| wheel                        | zoom                                                        |
| `Ctrl`+drag                  | zoom to a box                                               |

The pixel under the mouse is described in the corner: its value (or *masked*, or an
*overload* tag), its position, the resolution *d* and the angle 2θ.

### Side panel

- **3D view** of the selected area, as a surface, a mesh or bars, on a linear or
  log scale. The statistics of the area are shown below it.
  *Rocking* shows the same area up to 5 frames before or after.
- **Levels**: the histogram of the image with the colour limits. Drag the limits or
  type them, or choose an automatic top limit at the 90th, 99th or 99.9th percentile.
- **Scale**: linear, square root, log or symmetric log, and the colour map.
- **Overlays**: resolution rings, ice rings, beam centre, and spots
  (a simple picker for display: it does not replace a spot finder).
- **Dataset**: detector, size, number of frames, wavelength, distance, beam centre,
  resolution at the edge, rotation per frame, exposure and overload level.

The theme (dark or light) is chosen with the button at the top right.
Preferences are kept in the browser.

## Browser requirements

The image and the 3D view are drawn with WebGL ([h5web](https://h5web.panosc.eu/)
and three.js), which every current browser supports.
These libraries are loaded only when the tab is opened.
An EIGER 16M image is about 7 MB to download.

## Server notes

- Images are decoded in separate worker processes, so browsing data does not slow the
  rest of the server.
- If a hardware object applies a full `gevent.monkey.patch_all()` (which makes
  database sessions per request), the data viewer routes give their database session
  back before they wait for an image, so that many image requests cannot use up the
  user database's connections.

The HTTP endpoints are listed in the [REST API](../rest-api/dataviewer.rst).
New data files are announced to the clients with the socket.io event
`data_viewer_live` (namespace `/hwr`):

```json
{"master": "/data/.../x_1_master.h5",
 "data_file": "/data/.../x_1_data_000003.h5",
 "first": 201, "last": 300}
```
