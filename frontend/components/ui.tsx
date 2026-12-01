import Image from "next/image";
import Link from "next/link";

const paths = {
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  moon: "M20.9 13.3A9 9 0 1 1 10.7 3.1a7 7 0 0 0 10.2 10.2Z",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  plus: "M12 5v14M5 12h14",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  back: "M20 12H5m6-6-6 6 6 6",
  chevron: "m9 6 6 6-6 6",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18m-9-9c5 5 5 13 0 18-5-5-5-13 0-18Z",
  box: "m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12 4 7.5m8 4.5v9m-4-15.75 8 4.5",
  branch: "M6 8v9m0-4c8 0 11-1 11-5M8 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm11 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  rocket: "M7 14C9 7 14 4 21 3c-1 7-4 12-11 14l-3-3Zm0 0-4 1 1-4 5-2m1 8-1 4 4-1 2-5m1-6h.01M3 21l3-3",
  logout: "M10 4H5v16h5m4-12 4 4-4 4m-5-4h9",
  search: "m16 16 4 4m-2-9a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z",
  external: "M14 4h6v6m0-6-9 9m7 0v7H4V6h7",
  check: "m5 12 4 4L19 6",
  terminal: "m5 7 5 5-5 5m8 0h6",
  server: "M4 5h16v6H4zm0 8h16v6H4zm3-5h.01m0 8h.01",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v2",
} as const;

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function Brand() {
  return <Link className="brand" href="/"><Image src="/cloudploy.svg" alt="" width={34} height={34} unoptimized />CloudPloy</Link>;
}

export function Notice({ message }: { message: string }) {
  return <p className="notice" role="alert">{message}</p>;
}

export function Pipeline({ dark = false }: { dark?: boolean }) {
  return <div className={`pipeline ${dark ? "pipeline-dark" : ""}`} aria-hidden="true">
    <div className="pipeline-label"><Icon name="branch" size={14} /> Deployment paths</div>
    <div className="pipeline-map">
      <div className="pipeline-node source-node"><Icon name="branch" /><span>GitHub<small>Source</small></span></div>
      <div className="pipeline-line" />
      <div className="pipeline-node build-node"><Icon name="terminal" /><span>Build<small>CloudPloy</small></span></div>
      <div className="pipeline-fork" />
      <div className="pipeline-destinations">
        <div className="pipeline-node"><Icon name="globe" /><span>Static site<small>Amazon S3</small></span></div>
        <div className="pipeline-node"><Icon name="box" /><span>Container image<small>Amazon ECR</small></span></div>
      </div>
    </div>
  </div>;
}
