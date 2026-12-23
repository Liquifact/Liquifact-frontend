declare namespace JSX {
  interface IntrinsicAttributes {
    key?: string | number | bigint | null;
  }
}

declare const process: {
  env: Record<string, string | undefined>;
};
