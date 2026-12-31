import { sources } from "../source";
import { parse } from "../syntax";

export const previews = (await sources(["live"], "**/preview.tsx")).map(source => {
  const [, folder, name] = /^live\/([^/]+)\/([^/]+)\/preview\.tsx$/.exec(source.file) ?? [];
  return { ...source, folder, name, syntax: parse(source.file, source.text) };
});
