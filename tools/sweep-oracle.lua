-- One sweep case in Neovim (tools/sweep-oracle.ts runs it): the start text
-- opened as a file, so the buffer has no undo history and `U` no line to take
-- back, the cursor set, the keys fed as typed, and the resulting text and
-- cursor written out as JSON.
local case = vim.json.decode(io.open(os.getenv("SWEEP_CASE")):read("a"))
vim.cmd(os.getenv("SWEEP_SET"))
vim.cmd.edit(vim.fn.fnameescape(os.getenv("SWEEP_TEXT")))
vim.api.nvim_win_set_cursor(0, { case.cursor[1] + 1, case.cursor[2] })
vim.api.nvim_feedkeys(vim.api.nvim_replace_termcodes(case.keys, true, true, true), "xt", false)
local pos = vim.api.nvim_win_get_cursor(0)
local out = io.open(os.getenv("SWEEP_OUT"), "w")
out:write(vim.json.encode({
  text = vim.api.nvim_buf_get_lines(0, 0, -1, false),
  cursor = { pos[1] - 1, pos[2] },
  mode = vim.api.nvim_get_mode().mode,
}))
out:close()
vim.cmd("qa!")
