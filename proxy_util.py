"""
Shared SCRAPER_PROXY helper.

GitHub-hosted runners get blocked or DNS-poisoned by a couple of sites (STA's
Cloudflare 403, Entrio's DNS failure) that work fine from a home IP. Setting
SCRAPER_PROXY=http://user:pass@host:port routes just those scrapers' traffic
through a proxy instead.
"""
import os
from urllib.parse import urlparse

PROXY_URL = os.environ.get("SCRAPER_PROXY")


def requests_proxies():
    """dict for requests.Session.proxies, or None if no proxy configured."""
    if not PROXY_URL:
        return None
    return {"http": PROXY_URL, "https": PROXY_URL}


def playwright_proxy():
    """dict for playwright's launch(proxy=...), or None if no proxy configured."""
    if not PROXY_URL:
        return None
    u = urlparse(PROXY_URL)
    proxy = {"server": f"{u.scheme}://{u.hostname}:{u.port}"}
    if u.username:
        proxy["username"] = u.username
    if u.password:
        proxy["password"] = u.password
    return proxy
