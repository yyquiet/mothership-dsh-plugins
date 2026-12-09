/** An unexecuted model tool request that can be corrected without repeating the Peri turn. */
export class ToolRejection extends Error {
  constructor(message) {
    super(message)
    this.name = 'ToolRejection'
  }
}
