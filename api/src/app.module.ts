import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { Database } from "./database";
import { PlatformAuditController } from "./platform-audit.controller";
import { PlatformConsoleController } from "./platform-console.controller";
import { PlatformUsersController } from "./platform-users.controller";
import { TenantAuthController } from "./tenant-auth.controller";
import { TenantSalesController } from "./tenant-sales.controller";
import { TenantPurchaseController } from "./tenant-purchase.controller";
import { TenantInventoryController } from "./tenant-inventory.controller";
import { TenantManufacturingController } from "./tenant-manufacturing.controller";
import { TenantJobworkController } from "./tenant-jobwork.controller";
import { TenantHrController } from "./tenant-hr.controller";
import { TenantFinanceController } from "./tenant-finance.controller";
import { AiVoiceController } from "./ai-voice.controller";
import { ClaudeService } from "./claude.service";
import { PhoneService } from "./phone.service";
import { TenantAiController } from "./tenant-ai.controller";
import { MessagesService } from "./messages.service";
import { TenantMessagesController } from "./tenant-messages.controller";
import { TenantWorkspaceController } from "./tenant-workspace.controller";
import { PlatformTenantsController } from "./platform-tenants.controller";

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 5 }])],
  controllers: [AuthController, PlatformAuditController, PlatformTenantsController, PlatformConsoleController, PlatformUsersController, TenantAuthController, TenantSalesController, TenantPurchaseController, TenantInventoryController, TenantManufacturingController, TenantJobworkController, TenantHrController, TenantFinanceController, TenantWorkspaceController, TenantMessagesController, TenantAiController, AiVoiceController],
  providers: [Database, AuthService, MessagesService, ClaudeService, PhoneService],
})
export class AppModule {}
