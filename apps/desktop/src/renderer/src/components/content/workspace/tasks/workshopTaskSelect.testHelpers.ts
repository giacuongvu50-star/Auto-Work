import { fireEvent, screen } from "@testing-library/react";

export function selectWorkshopTask(label: string, id: string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  const option = screen.getAllByRole("option").find(item => item.dataset.value === id);
  if (!option) throw new Error(`未找到任务 ${id}`);
  fireEvent.click(option);
}
