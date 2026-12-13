"""Install the public web edition ahead of legacy administrator routes."""
import re

from fastapi import HTTPException, Request
from fastapi.routing import APIRoute
from fastapi.responses import JSONResponse
from starlette._utils import get_route_path

from .web_accounts import current_user, initialize_web, install_account_routes, require_admin, require_user
from .web_book_requests import install_book_request_routes
from .web_book_grants import install_book_grants
from .web_catalog import authorized_book, install_catalog_routes
from .web_comments import install_comment_routes
from .web_collections import install_collection_routes
from .web_experience import install_experience_routes
from .web_saved_searches import install_saved_search_routes
from .web_membership import install_membership_routes
from .web_notices import install_notice_routes
from .web_personal import install_personal_routes
from .web_public import install_public_routes
from .link_import import install_link_import
from .folder_import import install_folder_import
from .web_profile import install_profile_routes
from .web_publication import install_publication_routes
from .web_sources import install_source_routes

PUBLIC = {'/api/health', '/api/auth/status', '/api/auth/setup', '/api/auth/login', '/api/auth/register', '/api/auth/register/email-code', '/api/auth/local-setup-code', '/api/auth/forgot-password', '/api/auth/reset-password'}
NAS_ONLY = {'/api/about', '/api/config', '/api/filesystem', '/api/directories', '/api/directories/{did}',
            '/api/backup', '/api/jobs/center', '/api/jobs/{jid}/children'}


def authorize(store, request):
    path = get_route_path(request.scope)
    if path in PUBLIC:
        return None
    if request.method in ('GET', 'HEAD') and (
        path in {'/api/public/catalog', '/api/public/membership', '/api/public/notices'}
        or re.fullmatch(r'/api/public/notices/[0-9a-f]{32}/image', path)
        or re.fullmatch(r'/api/public/books/[^/]+(?:/(?:cover|comments))?', path)
        or re.fullmatch(r'/api/public/collections(?:/[0-9a-f]{32})?', path)
    ):
        return None
    user = current_user(store, request)
    if not user:
        return JSONResponse({'detail': '请先登录'}, 401, headers={'Cache-Control': 'no-store'})
    request.state.user = user
    # This edition never exposes the old offline protocol or restore surface.
    if path.startswith('/api/mobile/') or path == '/api/restore' or path.endswith('/merge'):
        return JSONResponse({'detail': '公众网站未开放此接口'}, 403)
    if user['role'] == 'admin':
        return None
    if (request.method == 'POST' and re.fullmatch(r'/api/books/[^/]+/comments', path)
            or request.method in ('PATCH', 'DELETE') and re.fullmatch(r'/api/books/[^/]+/comments/[0-9a-f]{32}', path)):
        # Comment routes independently check published state and comment ownership.
        return None
    allowed = (
        path in {'/api/books', '/api/me', '/api/me/avatar', '/api/membership', '/api/membership/entitlements', '/api/orders', '/api/notes', '/api/preferences', '/api/shelves', '/api/activity', '/api/statistics', '/api/auth/logout', '/api/auth/change-password'}
        or re.fullmatch(r'/api/books/[^/]+(?:/(?:state|cover))?', path)
        or re.fullmatch(r'/api/versions/[^/]+/(?:content|file)', path)
        or request.method == 'GET' and re.fullmatch(r'/api/versions/[^/]+/figures(?:/\d+/\d+)?', path)
        or re.fullmatch(r'/api/(?:notes|progress)/[^/]+', path)
        or path.startswith('/api/shelves/')
        or re.fullmatch(r'/api/orders/[^/]+(?:/(?:submit|cancel))?', path)
        or path == '/api/me/reading-goal' and request.method in ('GET', 'PATCH')
        or path == '/api/me/reading-goal/calendar' and request.method == 'GET'
        or path in ('/api/me/experience', '/api/me/experience/history', '/api/me/experience/calendar') and request.method == 'GET'
        or path == '/api/me/saved-searches' and request.method in ('GET', 'POST')
        or request.method in ('PATCH', 'DELETE') and re.fullmatch(r'/api/me/saved-searches/[0-9a-f]{32}', path)
        or path == '/api/me/book-requests' and request.method in ('GET', 'POST')
        or request.method == 'POST' and re.fullmatch(r'/api/me/book-requests/[0-9a-f]{32}/withdraw', path)
    )
    if not allowed:
        return JSONResponse({'detail': '此操作需要管理员权限'}, 403)
    # Existing book routes include PATCH metadata, merge and cover uploads;
    # readers receive read-only metadata and mutate only their own book state.
    if path.startswith('/api/books/'):
        match = re.fullmatch(r'/api/books/([^/]+)(?:/(state|cover))?', path)
        if not match or (request.method not in ('GET', 'HEAD') and match[2] != 'state'):
            return JSONResponse({'detail': '此操作需要管理员权限'}, 403)
        try:
            authorized_book(store, user, match[1])
        except HTTPException as exc:
            return JSONResponse({'detail': exc.detail}, exc.status_code)
    return None


def install_web(app, store, roots, *, standalone_web=False):
    initialize_web(store)
    legacy = list(app.router.routes)
    app.router.routes.clear()
    install_public_routes(app, store, roots)
    install_notice_routes(app, store)
    install_link_import(app, store)
    install_folder_import(app, store)
    install_profile_routes(app, store)
    install_publication_routes(app, store, roots)
    install_book_grants(app, store)
    install_source_routes(app, store)
    install_account_routes(app, store)
    install_membership_routes(app, store)
    install_catalog_routes(app, store, roots)
    install_comment_routes(app, store)
    install_book_request_routes(app, store)
    install_collection_routes(app, store)
    install_experience_routes(app, store)
    install_saved_search_routes(app, store)
    install_personal_routes(app, store, roots)
    for route in legacy:
        path = getattr(route, 'path', '')
        if path.startswith('/api/mobile/') or path == '/api/restore' or path.endswith('/merge') or (standalone_web and path in NAS_ONLY):
            continue
        if isinstance(route, APIRoute) and path.startswith('/api/') and path != '/api/health':
            # A second, route-local boundary protects legacy handlers even under
            # ASGI root_path deployments. Only cover reads are reader-facing.
            handler = route.app
            cover = path == '/api/books/{bid}/cover' and route.methods <= {'GET', 'HEAD'}

            async def guarded(scope, receive, send, original=handler, public_cover=cover):
                request = Request(scope, receive)
                try:
                    if public_cover:
                        user = require_user(store, request)
                        authorized_book(store, user, scope['path_params']['bid'])
                    else:
                        require_admin(store, request)
                except HTTPException as exc:
                    await JSONResponse({'detail': exc.detail}, exc.status_code)(scope, receive, send)
                    return
                await original(scope, receive, send)

            route.app = guarded
        app.router.routes.append(route)
