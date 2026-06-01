import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { firstValueFrom } from 'rxjs';

// Why repository: isolate ALL Binance HTTP details (base URL, auth headers,
// HMAC signing, query serialization) here. Services above can stay pure
// business logic and become trivially testable by mocking this class.
@Injectable()
export class BinanceRepository {
  private readonly logger = new Logger(BinanceRepository.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly secretKey: string;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {
    this.baseUrl = this.config.get<string>('BINANCE_BASE_URL') ?? 'https://api.binance.com';
    this.apiKey = this.config.getOrThrow<string>('BINANCE_API_KEY');
    this.secretKey = this.config.getOrThrow<string>('BINANCE_SECRET_KEY');
  }

  // Public market endpoints: no signature, no API key needed.
  async getPublic<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const response = await firstValueFrom(this.http.get<T>(url, { params }));
    return response.data;
  }

  // Signed (private) endpoints: account, orders, etc.
  // Binance requires: timestamp + HMAC-SHA256(querystring, secret) -> "signature".
  async getSigned<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const timestamp = Date.now();
    const query = new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
      timestamp: String(timestamp),
    });
    const signature = createHmac('sha256', this.secretKey).update(query.toString()).digest('hex');
    query.append('signature', signature);

    const url = `${this.baseUrl}${path}?${query.toString()}`;
    const response = await firstValueFrom(
      this.http.get<T>(url, { headers: { 'X-MBX-APIKEY': this.apiKey } }),
    );
    return response.data;
  }
}
