import { Body, Controller, ForbiddenException, Header, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { PhoneService } from "./phone.service";

type Form = Record<string, string>;

/** Webhooks Twilio calls while a phone call is going on. Each one is checked against Twilio's signature. */
@Controller("v1/ai/voice")
export class AiVoiceController {
  constructor(private readonly phone: PhoneService) {}

  @Post("incoming")
  @HttpCode(200)
  @Header("content-type", "text/xml")
  async incoming(@Req() request: FastifyRequest, @Body() body: Form) {
    this.check(request, body);
    return this.phone.incoming(body.To ?? "", body.From ?? "", body.CallSid ?? "");
  }

  @Post(":id/answer")
  @HttpCode(200)
  @Header("content-type", "text/xml")
  async answer(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: Form) {
    this.check(request, body);
    return this.phone.answered(id);
  }

  @Post(":id/turn")
  @HttpCode(200)
  @Header("content-type", "text/xml")
  async turn(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: Form) {
    this.check(request, body);
    return this.phone.turn(id, body.SpeechResult ?? "");
  }

  @Post(":id/status")
  @HttpCode(200)
  async status(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: Form) {
    this.check(request, body);
    if (["completed", "busy", "no-answer", "failed", "canceled"].includes(body.CallStatus)) {
      // Writing the call up takes longer than Twilio waits, so answer first.
      void this.phone.finished(id, body.CallStatus, Number(body.CallDuration ?? 0)).catch(() => undefined);
    }
    return "";
  }

  /** Status callback for a phone number: Twilio does not know our call id here, only its own. */
  @Post("incoming-status")
  @HttpCode(200)
  async incomingStatus(@Req() request: FastifyRequest, @Body() body: Form) {
    this.check(request, body);
    if (body.CallStatus === "completed" && body.CallSid) void this.phone.finishedBySid(body.CallSid, Number(body.CallDuration ?? 0)).catch(() => undefined);
    return "";
  }

  private check(request: FastifyRequest, body: Form) {
    if (!this.phone.validSignature(request.url, body ?? {}, request.headers["x-twilio-signature"])) throw new ForbiddenException();
  }
}
