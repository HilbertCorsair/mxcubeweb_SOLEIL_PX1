"""Data viewer tab: frames, crops and statistics of collected datasets."""

import gzip
import json
import os

import numpy as np
import pytest
from mxcubecore import HardwareRepository as HWR

# imported here, not in a fixture: the test session replaces atexit.register,
# and h5py must register its clean-up at import or the interpreter crashes on exit
h5py = pytest.importorskip("h5py")
pytest.importorskip("hdf5plugin")

from mxcubecore.HardwareObjects.dataviewer import synth  # noqa: E402

API = "/mxcube/api/v0.1/dataviewer"


@pytest.fixture
def master(tmp_path):
    """A small synthetic NXmx dataset: 6 frames in two data files."""
    return synth.make_dataset(
        str(tmp_path), nx=200, ny=180, nframes=6, per_container=4, nspots=10
    )


@pytest.fixture
def viewer(client, master):
    ho = HWR.beamline.data_viewer
    ho.data_roots = [os.path.dirname(master)]
    return ho


def test_data_tab_needs_a_login(client):
    client.get("/mxcube/api/v0.1/login/signout")
    # sent to the login page, as for the other API routes
    assert client.get(f"{API}/live").status_code == 302


def test_meta_and_dataset_list(client, viewer, master):
    resp = client.get(f"{API}/meta", query_string={"path": master})
    assert resp.status_code == 200
    meta = json.loads(resp.data)
    assert (meta["nx"], meta["ny"], meta["nframes"]) == (200, 180, 6)

    directory = os.path.dirname(master)
    resp = client.get(f"{API}/datasets", query_string={"directory": directory})
    assert [d["name"] for d in json.loads(resp.data)] == ["synth_1"]


def test_image_is_the_packed_sum(client, viewer, master):
    resp = client.get(
        f"{API}/image",
        query_string={"path": master, "frame": 2, "count": 3, "ahead": 0},
    )
    assert resp.status_code == 200
    assert resp.headers["Content-Encoding"] == "gzip"
    assert resp.headers["X-Encoding"] == "u4-planes"
    assert resp.headers["X-Shape"] == "180,200"
    # as the browser unpacks it: four byte planes of uint32, top value masked
    planes = np.frombuffer(gzip.decompress(resp.data), np.uint8).reshape(4, -1)
    counts = planes.T.copy().view("<u4").reshape(180, 200)
    expected = viewer.call("roi", master, 2, 3, 0, 0, 200, 180)
    expected = np.frombuffer(expected["data"], "<f4").reshape(180, 200)
    masked = np.isnan(expected)
    assert (counts[masked] == 0xFFFFFFFF).all()
    assert np.array_equal(counts[~masked], expected[~masked])


def test_roi_histogram_and_spots(client, viewer, master):
    query = {"path": master, "frame": 1, "count": 2}
    resp = client.get(f"{API}/roi", query_string={**query, "x": 190, "y": 5})
    assert resp.status_code == 200
    # clipped to the detector edge
    assert resp.headers["X-Origin"] == "190,5"
    assert resp.headers["X-Shape"] == "32,10"
    assert len(resp.data) == 32 * 10 * 4

    hist = json.loads(client.get(f"{API}/histogram", query_string=query).data)
    assert set(hist["p"]) == {"p50", "p90", "p99", "p999"}
    spots = json.loads(client.get(f"{API}/spots", query_string=query).data)
    assert all({"x", "y", "counts", "snr"} <= set(s) for s in spots)


def test_errors(client, viewer, master):
    resp = client.get(f"{API}/meta", query_string={"path": "/etc/passwd"})
    assert resp.status_code == 403
    missing = master.replace("synth_1", "nothing")
    assert client.get(f"{API}/meta", query_string={"path": missing}).status_code == 404
    query = {"path": master, "frame": 99}
    assert client.get(f"{API}/image", query_string=query).status_code == 416


def test_live_announcement_reaches_the_clients(client, viewer, master):
    from mxcubeweb.app import MXCUBEApplication

    sio = MXCUBEApplication.server.flask_socketio.test_client(
        MXCUBEApplication.server.flask, namespace="/hwr"
    )
    data_file = master.replace("master", "data_000002")
    viewer.announce(master, data_file)
    live = {"master": master, "data_file": data_file, "first": 5, "last": 6}
    received = [
        m["args"][0]
        for m in sio.get_received("/hwr")
        if m["name"] == "data_viewer_live"
    ]
    assert received == [live]
    assert json.loads(client.get(f"{API}/live").data) == live
