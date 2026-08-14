import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@original-video/database";
import { ObjectStorage } from "@original-video/storage";
import { MEDIA_QUEUE, PUBLISH_QUEUE } from "@original-video/core";
import { Queue } from "bullmq";
import { Redis } from "ioredis";

export const MEDIA_QUEUE_TOKEN = Symbol("MEDIA_QUEUE");
export const PUBLISH_QUEUE_TOKEN = Symbol("PUBLISH_QUEUE");
export const REDIS_TOKEN = Symbol("REDIS");

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

@Injectable()
export class StorageService extends ObjectStorage implements OnModuleInit {
  async onModuleInit() {
    await this.ensureBucket();
  }
}

@Global()
@Module({
  providers: [
    PrismaService,
    StorageService,
    {
      provide: REDIS_TOKEN,
      useFactory: () => new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: null }),
    },
    {
      provide: MEDIA_QUEUE_TOKEN,
      inject: [REDIS_TOKEN],
      useFactory: (connection: Redis) => new Queue(MEDIA_QUEUE, { connection }),
    },
    {
      provide: PUBLISH_QUEUE_TOKEN,
      inject: [REDIS_TOKEN],
      useFactory: (connection: Redis) => new Queue(PUBLISH_QUEUE, { connection }),
    },
  ],
  exports: [PrismaService, StorageService, REDIS_TOKEN, MEDIA_QUEUE_TOKEN, PUBLISH_QUEUE_TOKEN],
})
export class InfrastructureModule {}
