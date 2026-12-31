"use client";
export const PrintButton = () => <button className="btn" onClick={() => {
  document.querySelectorAll("details").forEach((d) => (d.open = true));
  window.print();
}}>Print</button>;
