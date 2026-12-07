export default function DataTable({ columns, rows, label }) {
  return (
    <div className="table-scroll">
      <table aria-label={label}>
        <thead>
          <tr>
            {columns.map((c, j) => (
              <th key={j} scope="col">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {columns.map((c, j) => (
                <td key={j}>
                  {(Array.isArray(row) ? row[j] : row[c]) == null ? (
                    <span className="null-value">NaN</span>
                  ) : (
                    String(Array.isArray(row) ? row[j] : row[c])
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
