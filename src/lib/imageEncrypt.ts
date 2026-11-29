export async function compressAndStripExif(
  file: File,
  maxDimension = 960,
  quality = 0.78
): Promise<{base64: string; mimeType: string}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen inválido.'));
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo procesar el lienzo de imagen.'));
          return;
        }
        // Drawing onto canvas strips EXIF metadata (location, camera model)
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const mimeType = 'image/jpeg';
        const dataUrl = canvas.toDataURL(mimeType, quality);
        const base64 = dataUrl.split(',')[1] ?? '';
        if (!base64) {
          reject(new Error('Error al comprimir imagen.'));
          return;
        }
        resolve({base64, mimeType});
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
