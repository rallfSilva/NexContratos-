import type { Readable } from 'node:stream';
import {
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { ProblemException } from '../../common/problem/problem.exception';

/** Armazenamento de objetos visto pela API (S3 em produção, SeaweedFS no desenvolvimento). */
export interface ObjectStorage {
  readonly bucket: string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Readable>;
  /** Saúde do Painel NexMind: confere se o bucket responde. `false` sem configuração. */
  ping?(): Promise<boolean>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

@Injectable()
export class S3ObjectStorage implements ObjectStorage {
  readonly bucket: string;
  private readonly client: S3Client | null;

  constructor(@Inject(ENV) env: Env) {
    this.bucket = env.S3_BUCKET;
    this.client =
      env.S3_ENDPOINT && env.S3_ACCESS_KEY && env.S3_SECRET_KEY
        ? new S3Client({
            endpoint: env.S3_ENDPOINT,
            region: env.S3_REGION,
            forcePathStyle: true,
            credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
          })
        : null;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.require().send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async get(key: string): Promise<Readable> {
    const out = await this.require().send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return out.Body as Readable;
  }

  async ping(): Promise<boolean> {
    if (!this.client) return false;
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    return true;
  }

  private require(): S3Client {
    if (!this.client) {
      throw new ProblemException(
        'unavailable',
        'O armazenamento de arquivos não está configurado.',
      );
    }
    return this.client;
  }
}
