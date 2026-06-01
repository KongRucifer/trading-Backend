import { plainToInstance } from 'class-transformer';
import { IsNotEmpty, IsNumber, IsOptional, IsString, validateSync } from 'class-validator';

export class EnvironmentVariables {
  @IsString() @IsNotEmpty() BINANCE_API_KEY!: string;
  @IsString() @IsNotEmpty() BINANCE_SECRET_KEY!: string;
  @IsString() @IsNotEmpty() DATABASE_URL!: string;
  @IsString() @IsNotEmpty() JWT_SECRET!: string;

  @IsOptional() @IsString() JWT_EXPIRES_IN?: string;
  @IsOptional() @IsString() BINANCE_BASE_URL?: string;
  @IsOptional() @IsString() BINANCE_WS_BASE?: string;
  @IsOptional() @IsString() REDIS_HOST?: string;
  @IsOptional() @IsNumber() REDIS_PORT?: number;
  @IsOptional() @IsNumber() PORT?: number;
  @IsOptional() @IsString() FRONTEND_ORIGIN?: string;
  @IsOptional() @IsNumber() ROUND_DURATION_SECONDS?: number;
  @IsOptional() @IsNumber() PAYOUT_RATE?: number;
}

export function validateEnv(config: Record<string, unknown>) {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    throw new Error(`Invalid environment variables:\n${errors.toString()}`);
  }
  return validated;
}
