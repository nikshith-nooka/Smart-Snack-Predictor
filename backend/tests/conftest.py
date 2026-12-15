import pytest


@pytest.fixture(autouse=True)
def fresh_rate_limits():
    """Each test starts with empty rate-limit windows, so a suite that makes many searches in one minute isn't
    throttled; test_security.py lowers the limits itself to check them."""
    from app.security import limiter
    limiter.hits.clear()
    yield
