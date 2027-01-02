/* Phone photos can be 4 MB or more. Make them smaller, so they upload fast and fit in the browser's storage.
   1600 pixels keeps handwriting sharp. If the photo is still too big, try the next, smaller setting.
   The last three are needed only if an exam has very many photos. */
const SETTINGS = [
  { longestSide: 1600, quality: 0.85 },
  { longestSide: 1600, quality: 0.7 },
  { longestSide: 1400, quality: 0.6 },
  { longestSide: 1200, quality: 0.5 },
  { longestSide: 1000, quality: 0.5 },
  { longestSide: 1000, quality: 0.35 },
  { longestSide: 800, quality: 0.35 },
];
const MAX_PHOTO = 450_000; // characters of photo data, about 340 KB
const MAX_REQUEST = 4_300_000; // bytes. Everything is sent together, and the hosting site accepts at most 4.5 MB at once
const TOO_BIG = 'The photos and texts are too big to send together. Remove a photo or make a long text shorter, then try again.';

// So with many questions, each photo gets less.
export const photoLimit = (questionCount) => Math.min(MAX_PHOTO, 4_000_000 / questionCount);

function openPhoto(photo) {
  return new Promise((resolve, reject) => {
    const url = typeof photo === 'string' ? photo : URL.createObjectURL(photo);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This file could not be opened as a photo. Please use a JPG or PNG.')); };
    image.src = url;
  });
}

/* photo: a file from this device, or a photo that was made smaller before. Returns null if it cannot get small enough. */
export async function shrinkPhoto(photo, limit) {
  const image = await openPhoto(photo);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  for (const { longestSide, quality } of SETTINGS) {
    const scale = Math.min(1, longestSide / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    context.fillStyle = 'white'; // otherwise see-through areas turn black
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const smaller = canvas.toDataURL('image/jpeg', quality);
    if (smaller.length <= limit) return smaller;
  }
  return null;
}

/* All photos of one request, as the server wants them. If they do not fit together with the texts, the biggest ones get smaller. */
export async function photosForServer(photos, texts) {
  const fitting = [...photos];
  const smallestFirst = [...photos.keys()].filter((index) => photos[index]).sort((a, b) => photos[a].length - photos[b].length);
  let space = MAX_REQUEST - new Blob([JSON.stringify(texts)]).size;
  for (const [done, index] of smallestFirst.entries()) {
    const share = space / (smallestFirst.length - done); // what a small photo does not need is left for the bigger ones
    if (photos[index].length > share) fitting[index] = await shrinkPhoto(photos[index], share);
    if (!fitting[index]) throw new Error(TOO_BIG);
    space -= fitting[index].length;
  }
  if (space < 0) throw new Error(TOO_BIG); // the texts alone are too big
  return fitting.map(photoForServer);
}

/* The page shows photos with a "data:image/jpeg;base64," label in front. The server stores them without it. */
export const photoForServer = (photo) => (photo ? photo.split(',')[1] : null);
export const photoFromServer = (base64) => (base64 ? `data:image/jpeg;base64,${base64}` : null);
