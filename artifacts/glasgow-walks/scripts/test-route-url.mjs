import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const temp = await mkdtemp(join(tmpdir(), 'wanderglasgow-route-url-'));
try {
  const source = await readFile('src/route-url.ts', 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  await writeFile(join(temp, 'route-url.mjs'), output);
  const { buildGoogleMapsUrl, buildGoogleMapsRouteSegments, GOOGLE_MAPS_MOBILE_MAX_WAYPOINTS, GOOGLE_MAPS_DESKTOP_MAX_WAYPOINTS } = await import(pathToFileURL(join(temp, 'route-url.mjs')).href);
  for (const limit of [-1, 0.5, NaN, Infinity]) assert.throws(() => buildGoogleMapsRouteSegments([], limit), RangeError);

  const points = Array.from({ length: 13 }, (_, i) => ({
    lat: 55.8601234 + i * 0.001,
    lon: -4.2509876 - i * 0.001,
    name: i % 2 ? 'George Square | Glasgow' : 'George Square',
  }));
  const coordinates = points.map(p => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`);
  const params = url => new URL(url).searchParams;
  assert.equal(buildGoogleMapsUrl([]), '');
  assert.equal(buildGoogleMapsUrl(points.slice(0, 1)), '');
  const direct = new URL(buildGoogleMapsUrl(points.slice(0, 3)));
  assert.equal(direct.origin + direct.pathname, 'https://www.google.com/maps/dir/');
  assert.equal(direct.searchParams.get('api'), '1');
  assert.equal(direct.searchParams.get('travelmode'), 'walking');
  assert.equal(direct.searchParams.get('origin'), '55.860123,-4.250988');
  assert.equal(direct.searchParams.get('waypoints'), coordinates[1]);
  assert.equal(direct.searchParams.get('destination'), coordinates[2]);
  assert.equal(params(buildGoogleMapsUrl(points.slice(0, 2))).has('waypoints'), false);
  assert.equal(buildGoogleMapsUrl(points.slice(0, 3)), buildGoogleMapsUrl(points.slice(0, 3).map(({ lat, lon }) => ({ lat, lon }))));

  for (const limit of [GOOGLE_MAPS_MOBILE_MAX_WAYPOINTS, GOOGLE_MAPS_DESKTOP_MAX_WAYPOINTS]) {
    assert.deepEqual(buildGoogleMapsRouteSegments(points.slice(0, limit + 2), limit), []);
    for (const length of [limit + 3, points.length]) {
      const selected = points.slice(0, length);
      const segments = buildGoogleMapsRouteSegments(selected, limit);
      assert.equal(segments[0].startIndex, 0);
      assert.equal(segments.at(-1).endIndex, selected.length - 1);
      for (const [index, segment] of segments.entries()) {
        assert.ok(segment.points.length <= limit + 2);
        assert.deepEqual(segment.points, selected.slice(segment.startIndex, segment.endIndex + 1));
        if (index) assert.equal(segment.startIndex, segments[index - 1].endIndex);
        const p = params(segment.url);
        assert.equal(p.get('origin'), coordinates[segment.startIndex]);
        assert.equal(p.get('destination'), coordinates[segment.endIndex]);
        assert.deepEqual(p.get('waypoints')?.split('|') ?? [], coordinates.slice(segment.startIndex + 1, segment.endIndex));
      }
    }
  }
  console.log('Route URL checks passed: coordinates, precision, ambiguous names, mobile and desktop segmentation.');
} finally {
  await rm(temp, { recursive: true, force: true });
}
