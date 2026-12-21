import { Body, Controller, Get, Headers, HttpCode, Module, Param, Post } from "@nestjs/common";
import { CreatePlanReq } from "@ddotshub/contracts";
import { ZodPipe } from "../../lib/zod-pipe.js";
import { PlansService } from "./plans.service.js";

@Controller("v1/plans")
class PlansController {
  constructor(private readonly plans: PlansService) {}
  @Post() @HttpCode(201) create(@Body(new ZodPipe(CreatePlanReq)) body: CreatePlanReq) { return this.plans.create(body); }
  @Get(":id") get(@Param("id") id: string, @Headers("authorization") auth?: string) { return this.plans.get(id, auth); }
  @Get(":id/revoked") revoked(@Param("id") id: string) { return this.plans.revoked(id); }
  @Get(":id/signed") signed(@Param("id") id: string, @Headers("authorization") auth?: string) { return this.plans.signed(id, auth); }
}

@Module({ controllers: [PlansController], providers: [PlansService], exports: [PlansService] })
export class PlansModule {}
