import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import { buildOnuTemplateBuffer } from "./onu-workbook.ts";

const cellText = (value: ExcelJS.CellValue) => {
  if (value == null) return "";
  if (typeof value === "object" && "text" in value) return String(value.text);
  return String(value);
};

describe("buildOnuTemplateBuffer", () => {
  it("llena id, nombre y cédula y deja el serial vacío", async () => {
    const buffer = await buildOnuTemplateBuffer([
      { id: 9, name: "Diego Pérez", cedula: "20111222" },
      { id: 8, name: "Ana López", cedula: "16346456" },
    ]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const sheet = workbook.getWorksheet("Equipos");
    assert.ok(sheet);
    assert.equal(sheet.rowCount, 3);
    assert.deepEqual(
      [1, 2, 3, 4].map((column) => cellText(sheet.getRow(1).getCell(column).value)),
      ["Id", "Nombre del cliente", "Cédula", "Serial del equipo"],
    );
    assert.deepEqual(
      [1, 2, 3, 4].map((column) => cellText(sheet.getRow(2).getCell(column).value)),
      ["8", "Ana López", "16346456", ""],
    );
    assert.deepEqual(
      [1, 2, 3, 4].map((column) => cellText(sheet.getRow(3).getCell(column).value)),
      ["9", "Diego Pérez", "20111222", ""],
    );
  });
});
