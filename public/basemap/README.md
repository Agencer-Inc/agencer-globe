# The globe's own base map

Natural Earth (naturalearthdata.com), public domain. Prepared by
tools/prepare-basemap.mjs: fields stripped to a name and a rank, countries as
label points, coordinates rounded to 5 places.

Source: github.com/nvkelso/natural-earth-vector at commit
ca96624a56bd078437bca8184e78163e5039ad19, folder geojson/. Fetched Dec 21 2026.
Natural Earth is public domain: no credit line and no fee are required.

| file | from | input sha256 | output bytes | output sha256 |
|---|---|---|---|---|
| land.json | ne_50m_land.geojson | e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b | 1379117 | eb681af7b03e4d05e8e9b1a9784a79ac69b410bb6414c72883c49ed0802377df |
| lakes.json | ne_50m_lakes.geojson | d350b75978b26fe839b797c2c529b2fb8f47fb3983c03f4964e36d5df9378a52 | 440759 | cf490c760b5a776befb3444c2373365b93e6059aa6b746fc3436b6c062d01662 |
| borders.json | ne_50m_admin_0_boundary_lines_land.geojson | 2faac4f6b34386f3d21b6e018cf151f241f00e5c936d44dd17d7d9bfb147fa48 | 430640 | 0d41702a2cd12bd21bc7b90c0ea5f360ce315c927e5cc50c3747e93cfaafbca8 |
| countries.json | ne_50m_admin_0_countries.geojson | 3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb | 30068 | 7e38152171236746559e30403571eb48ff5d173b3a711f0baea1dfcc7e565ae7 |
| places.json | ne_10m_populated_places_simple.geojson | fd3fa867a320cbd5c5b6bb5bc550afeec2939fb2cef688e508007282a55ac42f | 904868 | e45bce9a5cd6aaaf1e29404186df29c5d2d0c40472cc0939fc398a8211762bcc |

Total kept: 3185452 bytes. The tool ran its three self-checks (all PASS) before
it printed these lines.
