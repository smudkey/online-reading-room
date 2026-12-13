from fastapi.testclient import TestClient

from test_web_catalog import site


def test_saved_search_reuses_filters_and_is_private(site):
    app, admin, reader = site
    path = '/api/me/saved-searches'
    assert reader.get(path).json()['searches'] == []
    saved = reader.post(path, json={
        'name': ' 免费 EPUB ', 'filters': {'q': ' 文学 ', 'access':'free', 'format':'epub', 'sort':'relevance', 'view':'list'},
    }).raise_for_status().json()
    assert saved['name'] == '免费 EPUB'
    assert saved['filters'] == {'q':'文学','access':'free','format':'EPUB','sort':'relevance','view':'list'}
    assert admin.get(path).json()['searches'] == []
    assert reader.get(path).headers['Cache-Control'] == 'no-store'
    item = path+'/'+saved['id']
    assert admin.patch(item, json={'name':'别人的筛选'}).status_code == 404
    assert admin.delete(item).status_code == 404
    assert reader.post(path, json={'name':'重复','filters':saved['filters']}).status_code == 409
    renamed = reader.patch(item, json={'name':'文学试读'}).raise_for_status().json()
    assert renamed == {**saved, 'name':'文学试读'}
    assert reader.get(path).json()['searches'] == [renamed]
    assert reader.delete(item).status_code == 204
    assert reader.get(path).json()['searches'] == []
    with TestClient(app) as guest:
        assert guest.get(path).status_code == 401


def test_saved_search_bounds_and_does_not_store_arbitrary_urls(site):
    _, _, reader = site
    path = '/api/me/saved-searches'
    for filters in ({}, {'q':'  '}, {'q':'test','page':4}, {'q':'test','url':'https://example.com'}, {'access':'unknown'}):
        assert reader.post(path, json={'name':'Named','filters':filters}).status_code == 422
    assert reader.post(path, json={'name':'  ','filters':{'q':'book'}}).status_code == 422
    for i in range(20):
        assert reader.post(path, json={'name':f'Search {i}','filters':{'q':str(i)}}).status_code == 201
    assert reader.post(path, json={'name':'Extra','filters':{'q':'extra'}}).status_code == 409
    data = reader.get(path).json()
    assert data['limit'] == 20
    assert len(data['searches']) == 20 and data['searches'][0]['name'] == 'Search 19'
