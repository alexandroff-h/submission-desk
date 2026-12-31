import Link from "next/link";

export default function NotFound() {
  return (
    <div className="page narrow">
      <div className="page-head"><div><h1>This page isn't here</h1><p>The submission may have been cleared when the demo started over.</p></div></div>
      <Link className="btn main" href="/">Go to your files</Link>
    </div>
  );
}
