// Submit the public PrimeQuiz teacher pages to IndexNow (Bing and other
// participating search engines). The key is public by design: it is hosted
// at https://primequiz-teacher.pages.dev/<key>.txt to prove ownership.
// Run after a deploy that changes these pages: node scripts/indexnow.mjs
const host = 'primequiz-teacher.pages.dev';
const key = 'eeef4c24ea1a4aaabb33c1acc17e8616';
const payload = {
  host,
  key,
  keyLocation: `https://${host}/${key}.txt`,
  urlList: [
    `https://${host}/`,
    `https://${host}/privacy`,
    `https://${host}/terms`,
    `https://${host}/contact`,
  ],
};

for (const endpoint of ['https://api.indexnow.org/indexnow', 'https://www.bing.com/indexnow']) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });
  console.log(endpoint, res.status, (await res.text()).slice(0, 200));
}
