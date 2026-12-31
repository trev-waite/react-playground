import type { IdeaProject } from "@react-playground/api";
import { format } from "@react-playground/format";
import { IdeaError } from "../ideas/ideaError";

/**
 * The idea's source as its Live component. An idea brought in from Live
 * imports its own Live folder's files by `@/live/<slug>/`; written into that
 * folder, those imports become `./`.
 */
export function buildComponentModule(
  componentName: string,
  source: string,
  slug: string,
): string {
  let body = source.trim();
  const placeholder = /export\s+function\s+Example\b/g;
  if ((body.match(placeholder) ?? []).length !== 1) {
    throw new Error("Portable source must export exactly one Example function");
  }
  body = body.replace(placeholder, `export function ${componentName}`);
  body = body.replaceAll(new RegExp(`((?:from|import)\\s*\\(?\\s*["'])@/live/${RegExp.escape(slug)}/`, "g"), "$1./");

  if (!body.endsWith("\n")) body += "\n";
  return body;
}

/**
 * A new card starts on paper on the light site and blue on the dark one, set
 * for a near-black component. Its swatches are then picked against the
 * component's real colors (src/lint/catalog/surfaces.test.ts). In a family folder the
 * family's card owns the surface, so a member declares only its title.
 */
export function buildPreviewModule(
  componentName: string,
  title: string,
  family = false,
): string {
  if (family) {
    return `import type { FamilyMemberMeta } from "@/lib/types";
import { ${componentName} } from "./${componentName}";

export const meta: FamilyMemberMeta = {
  title: ${JSON.stringify(title)},
};

export default function ${componentName}Preview() {
  return <${componentName} />;
}
`;
  }
  return `import type { CardMeta } from "@/lib/types";
import { ${componentName} } from "./${componentName}";

export const meta: CardMeta = {
  title: ${JSON.stringify(title)},
  surface: {
    light: { swatch: "paper", content: ["#111113"] },
    dark: { swatch: "blue", content: ["#111113"] },
  },
};

export default function ${componentName}Preview() {
  return <${componentName} />;
}
`;
}

/**
 * The idea's two Live files, laid out the way the repo writes code, since an idea's draft is free-form. A draft that
 * can't be laid out, such as one that doesn't parse, can't go Live as written; the error says where, by the draft's
 * own lines.
 */
export function buildLiveArtifact(document: IdeaProject, slug: string, family = false): {
  component: string;
  preview: string;
} {
  const draft = document.draft.portableSourceTemplate;
  try {
    format(document.sourceFile, draft);
  } catch (error) {
    throw new IdeaError("invalid_document", `The idea can't go Live as written: ${error instanceof Error ? error.message : String(error)}`, 422);
  }
  return {
    component: format(`${document.componentName}.tsx`, buildComponentModule(document.componentName, draft, slug)),
    preview: format("preview.tsx", buildPreviewModule(document.componentName, document.name, family)),
  };
}
