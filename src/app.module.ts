import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PptModule } from './ppt/ppt.module';
import { ConfigModule , ConfigService} from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';

@Module({
  imports: [PptModule, ConfigModule.forRoot({
      isGlobal: true,
    }),  MongooseModule.forRootAsync({
      inject: [ConfigService],

      useFactory: (configService: ConfigService) => {
        const mongoUri = configService.get<string>('MONGODB_URI');

        if (!mongoUri) {
          throw new Error('MONGODB_URI is missing from .env');
        }

        return {
          uri: mongoUri,
        };
      },
    }),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
