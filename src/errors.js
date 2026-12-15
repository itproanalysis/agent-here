export class StationError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
