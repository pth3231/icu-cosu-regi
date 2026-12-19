import Sortable from "sortablejs";

// Drag-and-drop lists opt in with data-sortable. Saving is the server's job (HTMX).
document.querySelectorAll<HTMLElement>("[data-sortable]").forEach((el) => {
  new Sortable(el, { animation: 150 });
});
