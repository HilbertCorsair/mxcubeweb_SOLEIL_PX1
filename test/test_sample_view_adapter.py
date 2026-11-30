"""Timed shape updates sent by the sample view adapter."""

from types import SimpleNamespace

from mxcubeweb.core.adapter import sample_view_adapter
from mxcubeweb.core.adapter.sample_view_adapter import SampleViewAdapter


class FakeShape:
    def __init__(self, sid, screen_coord, name="G1"):
        self.id = sid
        self.screen_coord = screen_coord
        self.name = name

    def as_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "screen_coord": self.screen_coord,
            "state": "SAVED",
        }


def make_adapter(shapes):
    sent = []
    adapter = SimpleNamespace(
        _ho=SimpleNamespace(get_shapes=lambda: shapes),
        app=SimpleNamespace(
            server=SimpleNamespace(
                emit=lambda event, data, namespace: sent.append((event, data))
            )
        ),
        _sent_static_shapes=None,
        _last_full_shapes_emit=0.0,
    )
    return adapter, sent


def test_only_positions_sent_while_shapes_move(monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(sample_view_adapter.time, "time", lambda: clock[0])
    shape = FakeShape("G1", (10, 20))
    adapter, sent = make_adapter([shape])

    SampleViewAdapter._emit_shapes_updated(adapter)
    assert sent[-1][0] == "update_shapes"
    assert sent[-1][1]["t"] == 1000.0

    # Moved only: positions with the server time
    clock[0] += 0.1
    shape.screen_coord = (11, 21)
    SampleViewAdapter._emit_shapes_updated(adapter)
    assert sent[-1] == (
        "update_shape_positions",
        {"t": 1000.1, "positions": {"G1": {"screenCoord": (11, 21), "state": "SAVED"}}},
    )

    # Anything else changed: full update
    clock[0] += 0.1
    shape.name = "G1 renamed"
    SampleViewAdapter._emit_shapes_updated(adapter)
    assert sent[-1][0] == "update_shapes"

    # Full update again after the keyframe interval, even if only moved
    clock[0] += sample_view_adapter.POSITIONS_KEYFRAME_S
    shape.screen_coord = (12, 22)
    SampleViewAdapter._emit_shapes_updated(adapter)
    assert sent[-1][0] == "update_shapes"
