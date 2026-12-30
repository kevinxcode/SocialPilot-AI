/** Error with a code the UI translates; the message itself is plain Indonesian. */
export class ProjectError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'ProjectError';
  }
}

/** '' stays empty; "cuciqu.com" becomes https://cuciqu.com; anything that is not http(s) is refused. */
export function normalizeUrl(value: string | undefined): string {
  const text = (value ?? '').trim();
  if (!text) return '';
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
    if (/^https?:$/.test(u.protocol) && (u.hostname.includes('.') || u.hostname === 'localhost') && !/\s/.test(text)) {
      return /^https?:/i.test(text) ? text : `https://${text}`;
    }
  } catch {
    /* refused below */
  }
  throw new ProjectError('url', `Alamat "${text.slice(0, 60)}" tidak valid. Gunakan alamat http:// atau https://`);
}

export function requireName(value: string | undefined): string {
  const name = (value ?? '').trim();
  if (!name) throw new ProjectError('name', 'Nama wajib diisi');
  if (name.length > 120) throw new ProjectError('nameLength', 'Nama maksimal 120 karakter');
  return name;
}

export function checkLogo(logo: string | undefined): string | undefined {
  if (!logo) return undefined;
  // Synced with the row, so it must stay far below the 1 MB limit of a cloud document.
  if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(logo) || logo.length > 200_000) throw new ProjectError('logo', 'Logo tidak valid atau terlalu besar');
  return logo;
}

/** Shrinks a picked image to a small data URL that can be stored and synced with the row. */
export async function logoFromFile(file: File, size = 192): Promise<string> {
  if (!file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) throw new ProjectError('logo', 'Pilih gambar (maksimal 15 MB)');
  const bmp = await createImageBitmap(file).catch(() => {
    throw new ProjectError('logo', 'Gambar tidak dapat dibaca. Gunakan PNG, JPG, atau WebP');
  });
  const scale = Math.min(1, size / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return checkLogo(canvas.toDataURL('image/webp', 0.85)) ?? '';
}
