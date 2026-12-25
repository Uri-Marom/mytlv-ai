// These sites publish posters of 1-4 MB. Vercel shrinks them for phones; the
// addresses must also be allowed in vercel.json. Everything else loads directly.
const HEAVY = [
  "https://ozentelaviv.com/",
  "https://images.lumacdn.com/",
  "https://gagarin.co.il/",
  "https://www.cinema.co.il/",
  "https://radical.org.il/",
  "https://hameretz2.org/",
  "https://sdc.smarticket.co.il/",
  "https://qdgedsxhlcmgtrkxaxsu.supabase.co/storage/",
  "https://s3.eu-central-1.amazonaws.com/yt-s3/",
  "https://static.wixstatic.com/media/",
  "https://storage.googleapis.com/partiq-media-bucket/",
];

export const small = url => HEAVY.some(h => url.startsWith(h)) ? `/_vercel/image?url=${encodeURIComponent(url)}&w=828&q=75` : url;
