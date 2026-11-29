// Text files bundled as strings (Vite's ?raw), for templates kept as files.
declare module '*?raw' {
  const text: string;
  export default text;
}
