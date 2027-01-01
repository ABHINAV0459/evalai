/* Phone photos can be 4 MB or more. Make them smaller, so they upload fast and fit in the browser's storage.
   1600 pixels keeps handwriting sharp. If the photo is still too big, try the next, smaller setting. */
const SETTINGS = [
  { longestSide: 1600, quality: 0.85 },
  { longestSide: 1600, quality: 0.7 },
  { longestSide: 1400, quality: 0.6 },
  { longestSide: 1200, quality: 0.5 },
];
const MAX_PHOTO = 450_000; // characters of photo data, about 340 KB

// All answers are sent together, and the server accepts about 4 MB at once. So with many questions, each photo gets less.
export const photoLimit = (questionCount) => Math.min(MAX_PHOTO, 4_000_000 / questionCount);

function openPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This file could not be opened as a photo. Please use a JPG or PNG.')); };
    image.src = url;
  });
}

export async function shrinkPhoto(file, limit = MAX_PHOTO) {
  const image = await openPhoto(file);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  let photo;
  for (const { longestSide, quality } of SETTINGS) {
    const scale = Math.min(1, longestSide / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    context.fillStyle = 'white'; // otherwise see-through areas turn black
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    photo = canvas.toDataURL('image/jpeg', quality);
    if (photo.length <= limit) break;
  }
  return photo;
}

/* The page shows photos with a "data:image/jpeg;base64," label in front. The server stores them without it. */
export const photoForServer = (photo) => (photo ? photo.split(',')[1] : null);
export const photoFromServer = (base64) => (base64 ? `data:image/jpeg;base64,${base64}` : null);
