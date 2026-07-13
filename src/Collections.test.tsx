import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollectionDetail, CollectionRow, CollectionView } from "../shared/contracts";
import { api } from "./api";
import { CollectionSurface, filterAndSortCollectionRows, groupCollectionRows } from "./Collections";

const statusProperty = {
  id: "status",
  collectionId: "collection-1",
  name: "Status",
  type: "select" as const,
  options: [{ id: "todo", name: "Todo" }, { id: "done", name: "Done" }],
  position: 0,
};

const tableView: CollectionView = {
  id: "table",
  collectionId: "collection-1",
  name: "Table",
  type: "table",
  config: { visiblePropertyIds: ["status"], groupPropertyId: null, filter: null, sort: null },
  position: 0,
};

const rows: CollectionRow[] = [
  { id: "row-1", collectionId: "collection-1", page: { id: "page-1", parentId: null, title: "Write spec", slug: "write-spec", icon: null, position: 0, isArchived: false, isPublished: false, updatedAt: "2026-01-01T00:00:00.000Z" }, position: 0, values: { status: "todo" }, updatedAt: "2026-01-01T00:00:00.000Z" },
  { id: "row-2", collectionId: "collection-1", page: { id: "page-2", parentId: null, title: "Deploy", slug: "deploy", icon: null, position: 1, isArchived: false, isPublished: false, updatedAt: "2026-01-02T00:00:00.000Z" }, position: 1, values: { status: "done" }, updatedAt: "2026-01-02T00:00:00.000Z" },
];

const detail: CollectionDetail = {
  id: "collection-1",
  name: "Roadmap",
  description: "",
  rowCount: 2,
  updatedAt: "2026-01-02T00:00:00.000Z",
  properties: [statusProperty],
  views: [tableView],
};

function renderCollection(canEdit = true, collection = detail) {
  const onOpenPage = vi.fn();
  vi.spyOn(api, "getCollection").mockResolvedValue(collection);
  vi.spyOn(api, "listCollectionRows").mockResolvedValue({ rows, nextCursor: null });
  vi.spyOn(api, "updateCollection").mockResolvedValue(detail);
  vi.spyOn(api, "updateCollectionRow").mockImplementation(async (_collectionId, rowId, input) => {
    const row = rows.find((candidate) => candidate.id === rowId)!;
    return { ...row, values: { ...row.values, ...input.values } };
  });
  render(<CollectionSurface collectionId="collection-1" canEdit={canEdit} onOpenPage={onOpenPage} onPageChange={vi.fn()} onPageArchived={vi.fn()} onCollectionChange={vi.fn()} />);
  return { onOpenPage };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("collection view transforms", () => {
  it("filters, sorts, and groups rows using saved view configuration", () => {
    const view: CollectionView = { ...tableView, config: { ...tableView.config, filter: { propertyId: "status", operator: "is_not_empty" }, sort: { propertyId: "title", direction: "desc" } } };
    expect(filterAndSortCollectionRows(rows, view).map((row) => row.page.title)).toEqual(["Write spec", "Deploy"]);
    expect(groupCollectionRows(rows, statusProperty).map((group) => [group.name, group.rows.length])).toEqual([["Todo", 1], ["Done", 1], ["Uncategorized", 0]]);
  });
});

describe("CollectionSurface", () => {
  it("switches saved view modes and edits typed values", async () => {
    const listView: CollectionView = { ...tableView, id: "list", name: "List", type: "list" };
    const boardView: CollectionView = { ...tableView, id: "board", name: "Board", type: "board", config: { ...tableView.config, groupPropertyId: "status" } };
    vi.spyOn(api, "createCollectionView").mockImplementation(async (_id, input) => input.type === "list" ? listView : boardView);
    renderCollection();

    expect((await screen.findAllByRole("textbox", { name: "Row name" }))[0]).toHaveValue("Write spec");
    fireEvent.change(screen.getAllByRole("combobox", { name: "Status" })[0]!, { target: { value: "done" } });
    await waitFor(() => expect(api.updateCollectionRow).toHaveBeenCalledWith("collection-1", "row-1", { values: { status: "done" } }));

    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    expect(await screen.findByRole("button", { name: /Write spec/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    expect((await screen.findAllByText("Todo")).some((element) => element.tagName === "STRONG")).toBe(true);
    expect(screen.getAllByText("Done").some((element) => element.tagName === "STRONG")).toBe(true);
  });

  it("opens rows as pages and keeps viewer controls read-only", async () => {
    const viewerDetail = { ...detail, views: [tableView, { ...tableView, id: "list", name: "List", type: "list" as const }] };
    const { onOpenPage } = renderCollection(false, viewerDetail);

    const open = await screen.findByRole("button", { name: "Open Write spec" });
    fireEvent.click(open);
    expect(onOpenPage).toHaveBeenCalledWith("page-1");
    expect(screen.queryByRole("button", { name: /New$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add property" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Row name" })).not.toBeInTheDocument();
  });
});
