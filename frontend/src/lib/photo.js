const LONGEST_SIDE = 1600; // pixels: handwriting stays sharp, and the file stays small

/* Phone photos can be 4 MB or more. Make them smaller, so they upload fast and fit in the browser's storage. */
export function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, LONGEST_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.naturalWidth * scale);
      canvas.height = Math.round(image.naturalHeight * scale);
      const context = canvas.getContext('2d');
      context.fillStyle = 'white'; // otherwise see-through areas turn black
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file could not be opened as a photo. Please use a JPG or PNG.'));
    };
    image.src = url;
  });
}

/* The page shows photos with a "data:image/jpeg;base64," label in front. The server stores them without it. */
export const photoForServer = (photo) => (photo ? photo.split(',')[1] : null);
export const photoFromServer = (base64) => (base64 ? `data:image/jpeg;base64,${base64}` : null);
