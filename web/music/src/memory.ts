export function remembered(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch (error) {
    console.warn(error);
    return null;
  }
}

export function remember(name: string, value: string): void {
  try {
    localStorage.setItem(name, value);
  } catch (error) {
    console.warn(error);
  }
}
