from xrpcode.lease import Lease, valid_client_id


def test_table():
    l = Lease()
    assert l.current(0) is None
    assert l.request("a", False, 100) == "granted"
    assert l.request("a", False, 200) == "replaced_same"
    assert l.request("b", False, 300) == "busy"
    l.release("b")  # non-holder: nothing happens
    assert l.current(1100) == {"client_id": "a", "since_ms": 1000}
    assert l.request("b", True, 1200) == "taken_over"
    assert l.current(1500) == {"client_id": "b", "since_ms": 300}
    l.release("b")
    assert l.current(0) is None


def test_client_id_rules():
    assert valid_client_id("aB3_-" + "x" * 59)
    assert not valid_client_id("")
    assert not valid_client_id("x" * 65)
    assert not valid_client_id("a b")
