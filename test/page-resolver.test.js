"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  extractCandidates,
  extractPageMetadata,
  normalizePublicPage,
  resolvePublicPage,
} = require("../src/page-resolver");

test("extracts the page title and thumbnail", () => {
  assert.deepEqual(
    extractPageMetadata(`
      <meta property="og:title" content="A public Reel">
      <meta property="og:image" content="https://cdn.example/poster.jpg?a=1&amp;b=2">
    `),
    {
      thumbnail: "https://cdn.example/poster.jpg?a=1&b=2",
      title: "A public Reel",
    },
  );
});

test("normalizes supported public Instagram URLs", () => {
  assert.equal(
    normalizePublicPage("https://instagram.com/reel/Abc_123-/?utm_source=test"),
    "https://www.instagram.com/reel/Abc_123-/",
  );
  assert.equal(
    normalizePublicPage("https://instagram.com/accounts/login/"),
    null,
  );
  assert.equal(normalizePublicPage("https://youtube.com/watch?v=x"), null);
});

test("normalizes public YouTube watch, Shorts, and short URLs", () => {
  const canonical = "https://www.youtube.com/watch?v=QQlFFcxJzwI";
  assert.equal(
    normalizePublicPage(
      "https://www.youtube.com/watch?v=QQlFFcxJzwI&feature=share",
    ),
    canonical,
  );
  assert.equal(
    normalizePublicPage("https://youtu.be/QQlFFcxJzwI?t=10"),
    canonical,
  );
  assert.equal(
    normalizePublicPage("https://m.youtube.com/shorts/QQlFFcxJzwI"),
    canonical,
  );
});

test("resolves YouTube video and separate audio streams", async () => {
  const result = await resolvePublicPage(
    "https://www.youtube.com/watch?v=QQlFFcxJzwI",
    {
      extractor: async () => ({
        requested_formats: [
          {
            acodec: "none",
            filesize: 1234,
            height: 1080,
            url: "https://video.example/playback",
            vcodec: "avc1",
            width: 1920,
          },
          {
            acodec: "mp4a",
            url: "https://audio.example/playback",
            vcodec: "none",
          },
        ],
        thumbnail: "https://img.example/cover.jpg",
        title: "Public YouTube video",
      }),
    },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.candidates, ["https://video.example/playback"]);
  assert.equal(
    result.analysis.audioSourceUrl,
    "https://audio.example/playback",
  );
  assert.equal(result.variants[0].label, "1080p");
});

test("normalizes public Bilibili video URLs", () => {
  assert.equal(
    normalizePublicPage(
      "https://bilibili.com/video/BV1AM4y177fr?spm_id_from=test",
    ),
    "https://www.bilibili.com/video/BV1AM4y177fr",
  );
});

test("normalizes public Douyin video and short URLs", () => {
  assert.equal(
    normalizePublicPage(
      "https://www.douyin.com/video/7657927426404582641?previous_page=test",
    ),
    "https://www.douyin.com/video/7657927426404582641",
  );
  assert.equal(
    normalizePublicPage("https://v.douyin.com/C0jNvEFxW24/?share=test"),
    "https://v.douyin.com/C0jNvEFxW24/",
  );
  assert.equal(
    normalizePublicPage(
      "https://www.douyin.com/user/self?from_tab_name=main&modal_id=7667554823587351846&showTab=like",
    ),
    null,
  );
  assert.equal(
    normalizePublicPage("https://www.douyin.com/?recommend=1"),
    null,
  );
});

const DOUYIN_ID = "7723266789924293903";
const DOUYIN_URI = "v1e00fgi0000dcn8rg7og65rsc6itipg";
const DOUYIN_PLAY = (ratio) =>
  `https://aweme.snssdk.com/aweme/v1/play/?video_id=${DOUYIN_URI}&ratio=${ratio}&line=0`;
const douyinPost = (more) => ({
  aweme_id: DOUYIN_ID,
  desc: "@貓",
  images: null,
  video: {
    cover: { url_list: ["https://p3-sign.douyinpic.com/cover.webp?x=1"] },
    play_addr: {
      uri: DOUYIN_URI,
      url_list: [
        `https://aweme.snssdk.com/aweme/v1/playwm/?video_id=${DOUYIN_URI}&ratio=720p&line=0`,
      ],
    },
  },
  ...more,
});
const douyinSharePage = (videoInfoRes) =>
  `<html><script>window._ROUTER_DATA = ${JSON.stringify({
    loaderData: {
      video_layout: {},
      "video_(id)/page": { itemId: DOUYIN_ID, videoInfoRes },
    },
  })}</script></html>`;
// Answers like Douyin: short links redirect, share pages carry the post.
function douyinFetch(
  videoInfoRes = { filter_list: [], item_list: [douyinPost()] },
  location = `https://www.iesdouyin.com/share/video/${DOUYIN_ID}/?region=MY&from=web_code_link`,
) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ init, url });
    if (url.startsWith("https://v.douyin.com/")) {
      return { headers: new Headers({ location }), ok: false, status: 302 };
    }
    return {
      ok: true,
      status: 200,
      text: async () => douyinSharePage(videoInfoRes),
    };
  };
  return { fetchImpl, requests };
}

test("resolves a Douyin short link through its share page", async () => {
  const { fetchImpl, requests } = douyinFetch();
  const result = await resolvePublicPage("https://v.douyin.com/grEoNNgRiBU/", {
    extractor: assert.fail,
    fetchImpl,
  });
  assert.deepEqual(result, {
    candidateTypes: { [DOUYIN_PLAY("1080p")]: "video/mp4" },
    candidates: [DOUYIN_PLAY("1080p")],
    ok: true,
    pageUrl: `https://www.douyin.com/video/${DOUYIN_ID}`,
    provider: "douyin",
    thumbnail: "https://p3-sign.douyinpic.com/cover.webp?x=1",
    title: "@貓",
  });
  assert.deepEqual(
    requests.map(({ url }) => url),
    [
      "https://v.douyin.com/grEoNNgRiBU/",
      `https://www.iesdouyin.com/share/video/${DOUYIN_ID}/`,
    ],
  );
  assert.equal(requests[0].init.redirect, "manual");
  for (const { init } of requests) {
    assert.match(init.headers["User-Agent"], /iPhone/);
  }
});

test("resolves a Douyin video URL at the preferred quality", async () => {
  const { fetchImpl, requests } = douyinFetch();
  const result = await resolvePublicPage(
    `https://www.douyin.com/video/${DOUYIN_ID}?previous_page=web_code_link`,
    { fetchImpl, maxHeight: 720 },
  );
  assert.deepEqual(result.candidates, [DOUYIN_PLAY("720p")]);
  assert.equal(requests.length, 1);
  const low = await resolvePublicPage(
    `https://www.douyin.com/video/${DOUYIN_ID}`,
    { fetchImpl, maxHeight: 480 },
  );
  assert.deepEqual(low.candidates, [DOUYIN_PLAY("540p")]);
});

test("never takes another Douyin video for the one asked for", async () => {
  const { fetchImpl } = douyinFetch({
    filter_list: [],
    item_list: [douyinPost({ aweme_id: "7717669033324577498" })],
  });
  const result = await resolvePublicPage(
    `https://www.douyin.com/video/${DOUYIN_ID}`,
    { fetchImpl },
  );
  assert.deepEqual(result, {
    ok: false,
    reason: "Douyin did not return this video.",
  });
});

test("says why a Douyin post cannot be saved", async () => {
  const resolveWith = (fetched) =>
    resolvePublicPage(`https://www.douyin.com/video/${DOUYIN_ID}`, {
      fetchImpl: fetched.fetchImpl || fetched,
    });
  const reasonFor = async (fetched) => (await resolveWith(fetched)).reason;
  assert.equal(
    await reasonFor(
      douyinFetch({
        filter_list: [
          { aweme_id: DOUYIN_ID, filter_reason: "SYSTEM_ITEM_NOT_EXIST" },
        ],
        item_list: [],
      }),
    ),
    "This Douyin video was removed or is not public.",
  );
  assert.equal(
    await reasonFor(
      douyinFetch({
        item_list: [
          douyinPost({ images: [{ url_list: ["https://i.example"] }] }),
        ],
      }),
    ),
    "Douyin photo posts are not supported.",
  );
  const noUri = douyinPost();
  noUri.video.play_addr.uri = "https://bad.example/x";
  assert.equal(
    await reasonFor(douyinFetch({ item_list: [noUri] })),
    "Douyin did not expose a playable video.",
  );
  assert.equal(
    await reasonFor(async () => ({ ok: true, text: async () => "<html>" })),
    "Douyin's share page could not be read.",
  );
  assert.equal(
    await reasonFor(async () => ({ ok: false, status: 403 })),
    "Douyin's share page returned HTTP 403.",
  );
  assert.equal(
    await reasonFor(async () => {
      throw new TypeError("fetch failed");
    }),
    "Douyin could not be reached.",
  );
});

test("only follows a Douyin short link to a Douyin video", async () => {
  for (const location of [
    "https://www.douyin.com/",
    "https://evil.example/share/video/7723266789924293903/",
    "",
  ]) {
    const { fetchImpl, requests } = douyinFetch(undefined, location);
    const result = await resolvePublicPage("https://v.douyin.com/abc123/", {
      fetchImpl,
    });
    assert.deepEqual(result, {
      ok: false,
      reason: "This Douyin link does not lead to a video.",
    });
    assert.equal(requests.length, 1);
  }
});

test("extracts complete MP4 candidates from public page metadata", () => {
  const html = `
    <meta property="og:video" content="https://cdn.example/video.mp4?a=1&amp;b=2">
    <script>{"video_url":"https:\\/\\/cdn.example\\/second.mp4?x=1\\u0026y=2"}</script>
  `;
  assert.deepEqual(extractCandidates(html), [
    "https://cdn.example/video.mp4?a=1&b=2",
    "https://cdn.example/second.mp4?x=1&y=2",
  ]);
});

test("resolves complete direct media URLs", async () => {
  const url = "https://media.example/public/sample.webm";
  const result = await resolvePublicPage(url, {
    fetchImpl: async () => ({
      headers: new Headers({
        "content-length": "2048",
        "content-type": "video/webm",
      }),
      ok: true,
    }),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.candidates, [url]);
  assert.equal(result.candidateSizes[url], 2048);
});

test("resolves nnyy.in movie pages through the public media endpoint", async () => {
  const playlist = "https://vip.lz-cdn3.com/20221110/15741_e35bb863/index.m3u8";
  const requests = [];
  const result = await resolvePublicPage(
    "https://nnyy.in/dianying/20168832.html",
    {
      fetchImpl: async (url, options) => {
        requests.push({ options, url });
        return {
          json: async () => ({
            video_plays: [
              { play_data: playlist },
              { play_data: "https://media.example/movie.mp4" },
            ],
          }),
          ok: true,
        };
      },
    },
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://nnyy.in/_gp/20168832/hd");
  assert.equal(
    requests[0].options.headers.Referer,
    "https://nnyy.in/dianying/20168832.html",
  );
  assert.deepEqual(result.candidates, [playlist]);
  assert.equal(
    result.candidateTypes[playlist],
    "application/vnd.apple.mpegurl",
  );
  assert.equal(result.provider, "nnyy");
});

test("resolves complete media metadata on an authorized domain", async () => {
  const result = await resolvePublicPage(
    "https://media.owner.example/watch/demo",
    {
      authorizedDomains: ["owner.example"],
      fetchImpl: async () => ({
        ok: true,
        text: async () =>
          '<meta property="og:video" content="/files/demo.mp4">',
      }),
    },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.candidates, [
    "https://media.owner.example/files/demo.mp4",
  ]);
});

test("uses Internet Archive metadata for public media files", async () => {
  const result = await resolvePublicPage(
    "https://archive.org/details/public-sample",
    {
      fetchImpl: async () => ({
        json: async () => ({
          files: [
            { name: "movie.mp4", size: "4096" },
            { name: "playlist.m3u8", size: "10" },
          ],
          metadata: { title: "Public sample" },
        }),
        ok: true,
      }),
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.candidates.length, 2);
  assert.match(result.candidates[0], /movie\.mp4$/);
  assert.match(result.candidates[1], /playlist\.m3u8$/);
  assert.equal(result.title, "Public sample");
});

test("resolves a public page without browser response fragments", async () => {
  const result = await resolvePublicPage(
    "https://instagram.com/reel/Test123/",
    {
      extractor: false,
      fetchImpl: async () => ({
        ok: true,
        text: async () =>
          '<meta property="og:video:secure_url" content="https://cdn.example/full.mp4">',
      }),
    },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.candidates, ["https://cdn.example/full.mp4"]);
});

test("falls back to the maintained public-page extractor", async () => {
  const result = await resolvePublicPage(
    "https://instagram.com/reel/Test123/",
    {
      extractor: async () => ({
        requested_downloads: [
          { url: "https://cdn.example/resolved.mp4?token=test" },
        ],
      }),
      fetchImpl: async () => ({ ok: true, text: async () => "<html></html>" }),
    },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.candidates, [
    "https://cdn.example/resolved.mp4?token=test",
  ]);
});

test("does not expose extractor video-only format variants", async () => {
  const result = await resolvePublicPage(
    "https://instagram.com/reel/Test123/",
    {
      extractor: async () => ({
        requested_downloads: [
          { url: "https://cdn.example/combined.mp4", format_id: "3" },
        ],
        formats: [
          {
            acodec: "none",
            format_id: "dash-video",
            url: "https://cdn.example/video-only.mp4",
            vcodec: "vp9",
          },
        ],
      }),
      fetchImpl: async () => ({ ok: true, text: async () => "<html></html>" }),
    },
  );
  assert.deepEqual(result.candidates, ["https://cdn.example/combined.mp4"]);
});

test("uses Bilibili's own API when the extractor fails", async () => {
  const responses = [
    {
      ok: true,
      json: async () => ({
        code: 0,
        data: {
          cid: 1178865721,
          pic: "http://cdn.example/bilibili-cover.jpg",
          title: "Public Bilibili video",
        },
      }),
    },
    {
      ok: true,
      json: async () => ({
        code: 0,
        data: {
          durl: [
            {
              size: 27_169_211,
              url: "https://cdn.example/bilibili-combined.mp4",
            },
          ],
        },
      }),
    },
  ];
  const result = await resolvePublicPage(
    "https://www.bilibili.com/video/BV1AM4y177fr",
    {
      extractor: async () => {
        throw new Error("Unavailable");
      },
      fetchImpl: async (_url, { headers }) => {
        // Bilibili answers 412 to requests that pose as a browser.
        assert.equal(headers["User-Agent"], undefined);
        return responses.shift();
      },
    },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.candidates, [
    "https://cdn.example/bilibili-combined.mp4",
  ]);
  assert.equal(result.candidateSizes[result.candidates[0]], 27_169_211);
  assert.equal(result.thumbnail, "https://cdn.example/bilibili-cover.jpg");
});

test("prefers the extractor for Bilibili", async () => {
  const result = await resolvePublicPage(
    "https://www.bilibili.com/video/BV17f2KBcEm7",
    {
      fetchImpl: async () => ({ ok: false, status: 412 }),
      extractor: async () => ({
        requested_formats: [
          {
            acodec: "none",
            height: 1080,
            url: "https://cdn.example/bilibili-video.m4s",
            vcodec: "avc1",
          },
          {
            acodec: "mp4a.40.2",
            url: "https://cdn.example/bilibili-audio.m4s",
            vcodec: "none",
          },
        ],
        title: "Bilibili fallback",
      }),
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.title, "Bilibili fallback");
  assert.equal(
    result.analysis.audioSourceUrl,
    "https://cdn.example/bilibili-audio.m4s",
  );
  assert.equal(result.candidates[0], "https://cdn.example/bilibili-video.m4s");
});

test("serves the extractor thumbnail over https", async () => {
  const result = await resolvePublicPage(
    "https://www.bilibili.com/video/BV1GimUzfEyA/",
    {
      fetchImpl: async () => new Response("", { status: 412 }),
      extractor: async () => ({
        thumbnail: "http://i2.hdslb.com/bfs/archive/cover.jpg",
        url: "https://cdn.example/video.mp4",
        vcodec: "avc1.640033",
      }),
    },
  );
  assert.equal(result.thumbnail, "https://i2.hdslb.com/bfs/archive/cover.jpg");
});

test("asks the extractor for the preferred quality", async () => {
  let format = "";
  await resolvePublicPage("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
    extractor: async (_url, options) => {
      format = options.format;
      return { url: "https://cdn.example/video.mp4", vcodec: "vp9" };
    },
    maxHeight: 720,
    preferH264: false,
  });
  assert.match(format, /height<=720/);
  assert.doesNotMatch(format, /avc1/);
});

const AUDIO = {
  acodec: "mp4a.40.2",
  filesize: 10,
  url: "https://cdn.example/audio",
  vcodec: "none",
};
const video = (height, vcodec, more = {}) => ({
  acodec: "none",
  ext: "mp4",
  filesize: height,
  height,
  protocol: "https",
  url: `https://cdn.example/${height}-${vcodec}`,
  vcodec,
  ...more,
});

test("offers every quality, preferring H.264 and keeping the default", async () => {
  const chosen = video(1080, "avc1.64");
  const { candidates, variants } = await resolvePublicPage(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    {
      extractor: async () => ({
        formats: [
          AUDIO,
          video(720, "avc1.4d"),
          video(720, "av01.0"),
          chosen,
          video(1080, "av01.0"),
          video(1440, "vp9", { ext: "webm" }),
          video(480, "avc1.4d", { protocol: "m3u8_native" }),
          video(2160, "av01.0"),
        ],
        requested_formats: [chosen, AUDIO],
      }),
    },
  );
  assert.deepEqual(
    variants.map(({ label, size }) => [label, size]),
    [
      ["2160p · AV1", 2170],
      ["1080p", 1090],
      ["720p", 730],
    ],
  );
  assert.deepEqual(candidates, [chosen.url]);
  assert.ok(variants.some(({ url }) => url === chosen.url));
});

test("lists YouTube subtitles, without the machine translations", async () => {
  const resolve = (info) =>
    resolvePublicPage("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
      extractor: async () => ({
        requested_formats: [video(720, "avc1"), AUDIO],
        ...info,
      }),
    });
  const automatic = { "en-orig": [], fr: [], ms: [] };
  const spoken = await resolve({ automatic_captions: automatic });
  assert.deepEqual(spoken.subtitles, [
    { auto: true, code: "en-orig", language: "English (automatic)" },
  ]);
  const own = await resolve({
    automatic_captions: automatic,
    subtitles: { en: [], live_chat: [], ms: [{ name: "Malay" }] },
  });
  assert.deepEqual(
    own.subtitles.map(({ auto, code }) => [auto, code]),
    [
      [false, "en"],
      [false, "ms"],
    ],
  );
});

test("says why a page could not be read", async () => {
  const result = await resolvePublicPage(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    {
      extractor: async () => {
        throw new Error("ERROR: [youtube] x: Private video. Sign in if");
      },
    },
  );
  assert.match(result.reason, /private/);
});
