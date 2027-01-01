/** The files that go with a made-up email. */
export const FilesField = ({ id, live }: { id: string; live: boolean }) => (
  <div className="demo-field">
    <label htmlFor={id}>Files</label>
    <input id={id} name="files" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv,.txt" />
    <p>PDFs, fillable forms, {live ? "scans, photos, " : ""}.xlsx, .csv and .txt. Up to six, 4 MB together.</p>
  </div>
);
