const music = await new Promise((resolve) => {
  if (window.playdqmj1Music) resolve(window.playdqmj1Music);
  else window.addEventListener("playdqmj1music", () => resolve(window.playdqmj1Music), { once: true });
});
await music.ready;

await music.request({ method: "song.new", params: { title: "Two notes", bank: { source: "console" } } });
const track = await music.request({ method: "track.add", params: { name: "Lead", program: 2 } });
await music.request({
  method: "note.add",
  params: {
    track: track.id,
    notes: [
      { at: 0, key: 60, velocity: 100, length: 48 },
      { at: 48, key: 67, velocity: 100, length: 96 },
    ],
  },
});

const finished = new Promise((resolve, reject) => {
  const remove = music.on("export.changed", ({ state }) => {
    if (state === "running") return;
    remove();
    if (state === "done") resolve();
    else reject(new Error(`the export ended as ${state}`));
  });
});
await music.request({
  method: "export.start",
  params: { format: "wav", sample_rate: 48000, loops: 1, fade_seconds: 0 },
});
await finished;
const sound = await music.takeExport();
