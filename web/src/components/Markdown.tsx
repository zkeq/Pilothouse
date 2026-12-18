import { lazy, Suspense } from "react";

const MarkdownBody = lazy(() => import("./MarkdownBody"));

export function Markdown({ text }: { text: string }) {
  return <Suspense fallback={<span style={{whiteSpace:"pre-wrap"}}>{text}</span>}><MarkdownBody text={text}/></Suspense>;
}
