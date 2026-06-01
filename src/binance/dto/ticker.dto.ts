// Why DTOs: stable contract between backend and frontend. If Binance changes
// raw field names, only the service mapping changes — the API to the UI stays the same.
export class TickerPriceDto {
  symbol!: string;
  price!: number;
}

export class KlineDto {
  openTime!: number;
  open!: number;
  high!: number;
  low!: number;
  close!: number;
  volume!: number;
  closeTime!: number;
}
