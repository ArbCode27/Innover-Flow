export const saeSearchQuery = (
  raw: string,
): { cedula: string } | { nombre: string } | null => {
  const text = raw.trim();
  if (!text) return null;
  const digits = text.replace(/\D/g, "");
  const letters = text.replace(/[^a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]/g, "");
  if (digits.length >= 4 && letters.length < 3) return { cedula: digits };
  if (letters.length >= 3) return { nombre: text };
  return null;
};
