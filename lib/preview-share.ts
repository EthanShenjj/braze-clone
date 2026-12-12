import "server-only";
import sanitizeHtml from "sanitize-html";
import { getResource, listResources } from "./braze-store";

export const previewShareCsp = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const escapePreview = (text: string) => text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
export const samplePreviewProfile = { first_name: "Sofia", last_name: "Example", email: "sofia@example.com", user_id: "sample-user", country: "US", language: "en" };

export function redactPreviewText(text: string) {
  return text.replace(/\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[email address]")
    .replace(/\+?\d[\d\s().-]{8,}\d/g, "[phone number]")
    .replace(/\bhttps?:\/\/[^\s<"']+/gi, "[link]");
}

export function cleanPreviewMarkup(html: string, workspaceId: string) {
  const imageType = /^image\/(png|jpe?g|webp|gif)$/i;
  function imageSource(src?: string) {
    if (src && src.length <= 550_000 && /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(src)) {
      const stored = listResources("media").some(row => row.data.src === src && (row.data.workspaceId ?? "local") === workspaceId);
      if (stored) return src;
    }
    const id = src?.match(/^\/api\/message-assets\/([a-zA-Z0-9_-]+)$/)?.[1];
    const asset = id ? getResource(id) : null;
    if (asset?.type !== "message-assets" || String(asset.data.workspaceId ?? "local") !== workspaceId ||
        !imageType.test(String(asset.data.mime)) || typeof asset.data.base64 !== "string" || asset.data.base64.length > 1_000_000)
      return "";
    return `data:${asset.data.mime};base64,${asset.data.base64}`;
  }
  return sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "center"],
    allowedAttributes: {"*":["dir","align","width","height","bgcolor","style"],img:["src","alt","width","height"],
      td:["colspan","rowspan","valign"],table:["cellpadding","cellspacing","border"]},
    allowedStyles: {"*":{
      color:[/^#[0-9a-f]{3,8}$/i,/^[a-z]+$/i], "background-color":[/^#[0-9a-f]{3,8}$/i,/^[a-z]+$/i],
      "font-size":[/^\d{1,3}px$/], "font-weight":[/^(bold|normal|[1-9]00)$/], "text-align":[/^(left|right|center)$/],
      padding:[/^\d{1,2}px(?: \d{1,2}px){0,3}$/],
    }},
    allowedSchemesByTag:{img:["data"]},
    textFilter: redactPreviewText,
    transformTags: {
      a: (_tag,attrs) => ({tagName:"span",attribs:{style:attrs.style??""}}),
      img: (_tag,attrs): sanitizeHtml.Tag => {
        const src=imageSource(attrs.src);
        return src ? {tagName:"img",attribs:{...attrs,src,alt:redactPreviewText(attrs.alt??"")}} :
          {tagName:"span",attribs:{style:"color:gray"},text:redactPreviewText(attrs.alt || "Image unavailable in shared preview")};
      },
    },
  });
}
