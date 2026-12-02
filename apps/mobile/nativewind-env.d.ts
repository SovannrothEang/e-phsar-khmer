/// <reference types="nativewind/types" />

// Metro resolves `app/_layout.tsx`'s `../global.css` through NativeWind, but
// TypeScript has no declaration for a bare CSS side-effect import.
declare module "*.css";
