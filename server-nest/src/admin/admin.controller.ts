import { Controller, Get, Post, Put, Patch, Delete, Param, Body, UseGuards } from '@nestjs/common';
import { AdminService } from './admin.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';

@Controller('api/admin')
@UseGuards(JwtAuthGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  // ─── Status ───────────────────────────────────────────────────────────────
  @Get('status')
  getStatus() {
    return this.adminService.getStatus();
  }

  // ─── Users ───────────────────────────────────────────────────────────────
  @Get('users')
  listUsers(@CurrentUser() user: any) {
    return this.adminService.listUsers(user);
  }

  @Post('users')
  createUser(@CurrentUser() user: any, @Body() body: any) {
    return this.adminService.createUser(body, user);
  }

  @Put('users/:id')
  updateUserPut(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.adminService.updateUser(id, body, user);
  }

  @Patch('users/:id')
  updateUserPatch(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.adminService.updateUser(id, body, user);
  }

  @Delete('users/:id')
  deleteUser(@CurrentUser() user: any, @Param('id') id: string) {
    return this.adminService.deleteUser(id, user);
  }

  @Put('users/:id/agents')
  setUserAgents(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { agentIds: number[] }) {
    return this.adminService.setUserAgents(id, body.agentIds || [], user);
  }

  // ─── Agent Config ─────────────────────────────────────────────────────────
  @Get('agent-config')
  getAgentConfig() {
    return this.adminService.getAgentConfig();
  }

  @Put('agent-config')
  saveAgentConfig(@Body() body: { apiUrl: string; apiKey: string }) {
    return this.adminService.saveAgentConfig(body.apiUrl || '', body.apiKey || '');
  }

  @Get('agent-check')
  checkAgentConnection() {
    return this.adminService.checkAgentConnection();
  }

  // ─── Active Project ───────────────────────────────────────────────────────
  @Get('active-project')
  getActiveProject() {
    return this.adminService.getActiveProject();
  }

  @Put('active-project')
  setActiveProject(@Body() body: { projectId: string }) {
    return this.adminService.setActiveProject(body.projectId || '');
  }

  // ─── Projects ─────────────────────────────────────────────────────────────
  @Get('projects')
  listProjects() {
    return this.adminService.listProjects();
  }

  @Post('projects')
  createProject(@Body() body: any) {
    return this.adminService.createProject(body);
  }

  @Put('projects/:id')
  updateProject(@Param('id') id: string, @Body() body: any) {
    return this.adminService.updateProject(id, body);
  }

  @Delete('projects/:id')
  deleteProject(@Param('id') id: string) {
    return this.adminService.deleteProject(id);
  }

  @Get('projects/:id/agents')
  listProjectAgents(@Param('id') id: string) {
    return this.adminService.listProjectAgents(id);
  }

  @Patch('projects/:id/admin')
  updateProjectAdmin(@Param('id') id: string, @Body() body: any) {
    return this.adminService.updateProjectAdmin(id, body);
  }

  // ─── Agents ───────────────────────────────────────────────────────────────
  @Get('agents')
  listAgents() {
    return this.adminService.listAgents();
  }

  @Post('sync-agents')
  syncAgents() {
    return this.adminService.syncAgents();
  }

  // ─── External API Keys ────────────────────────────────────────────────────
  @Get('api-keys')
  listApiKeys() {
    return this.adminService.listApiKeys();
  }

  @Post('api-keys')
  createApiKey(@Body() body: { name: string; projectId: string; scope?: string }, @CurrentUser() user: any) {
    return this.adminService.createApiKey({ ...body, createdBy: user.userId });
  }

  @Delete('api-keys/:id')
  deleteApiKey(@Param('id') id: string) {
    return this.adminService.deleteApiKey(id);
  }

  // ─── ASR Config ──────────────────────────────────────────────────────────
  @Get('asr-config')
  getAsrConfig() {
    return this.adminService.getAsrConfig();
  }

  @Put('asr-config')
  updateAsrConfig(@Body() body: any) {
    return this.adminService.updateAsrConfig(body);
  }

  // ─── Settings ─────────────────────────────────────────────────────────────
  @Get('settings')
  getAllSettings() {
    return this.adminService.getAllSettings();
  }

  @Post('settings')
  setSetting(@Body() body: { key: string; value: string }) {
    return this.adminService.setSetting(body.key, body.value);
  }
}
