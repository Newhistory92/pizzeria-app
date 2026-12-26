// Metro/webpack handle CSS imports for web; TypeScript just needs to know the
// specifier is valid so side-effect imports like `import '@/global.css'` type-check.
declare module '*.css';
