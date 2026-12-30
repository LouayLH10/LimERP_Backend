import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
  Res,
  NotFoundException,
  Req,
  StreamableFile,
  Query,
} from '@nestjs/common';
import type { Response } from 'express';
import { generateClientTokenFromReadWriteToken} from '@vercel/blob/client';
import { handleUpload } from '@vercel/blob/client';
import type { HandleUploadBody } from '@vercel/blob/client';
import { ProjectService } from './project.service';
import { ProjectAiService } from './project-ai.service';

import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../generated/prisma/enums';

@Controller('projects')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
export class ProjectController {
  constructor(
    private readonly projectService: ProjectService,
    private readonly projectAiService: ProjectAiService,
  ) {}

  // =========================
  // CRUD PROJECTS
  // =========================
  @Post()
  create(@Body() createProjectDto: CreateProjectDto) {
    return this.projectService.create(createProjectDto);
  }

  @Get()
  findAll() {
    return this.projectService.findAll();
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.projectService.findOne(id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateProjectDto: UpdateProjectDto,
  ) {
    return this.projectService.update(id, updateProjectDto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.projectService.remove(id);
  }

  // =========================================================
  // UPLOAD DIRECT (PRESIGNED URL)
  // =========================================================

  /**
   * 1. Générer l'URL d'upload sécurisée
   */
  @Post('upload-token')
async getUploadToken(
  @Body() body: HandleUploadBody,
  @Req() req: Request,
) {
  return await handleUpload({
    body,
    request: req as unknown as globalThis.Request,
    onBeforeGenerateToken: async () => ({
      allowedContentTypes: [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ],
      maximumSizeInBytes: 15 * 1024 * 1024,
      validUntil: Date.now() + 300000, // 5 minutes (important pour les gros fichiers)
    }),
    onUploadCompleted: async ({ blob }) => {
      console.log('Upload terminé:', blob.url);
    },
  });
}
  @Post(':id/upload-url')
  async getUploadUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { fileName: string; fileType: string },
  ) {
    const token = await generateClientTokenFromReadWriteToken({
      token: process.env.BLOB_READ_WRITE_TOKEN,
      pathname: `specifications/${body.fileName}`,
      allowedContentTypes: [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ],
      maximumSizeInBytes: 15 * 1024 * 1024, // 15 Mo
      validUntil: Date.now() + 300000, // 5 minutes
            allowOverwrite: true, 

    });

    // On renvoie l'URL d'upload générée par Vercel
    const uploadUrl = `https://blob.vercel-storage.com/specifications/${body.fileName}`;

    return { uploadUrl, token };
  }

  /**
   * 2. Traiter le fichier après l'upload direct
   */
@Post(':id/specification/process')
async processSpecification(
  @Param('id', ParseUUIDPipe) id: string,
  @Body() body: { blobUrl: string; originalName: string; mimeType: string }, // 👈 Changement ici
) {
  return this.projectAiService.processSpecificationFromVercel(
    id,
    body.blobUrl,       // 👈 On passe l'URL
    body.originalName, 
    body.mimeType,
  );
}
  // =========================================================
  // GET SPECIFICATION FILE (Download)
  // =========================================================
  @Get(':id/specification/file')
  async getSpecificationFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const specification = await this.projectAiService.getSpecification(id);

    if (!specification || !specification.storagePath) {
      throw new NotFoundException('Cahier des charges introuvable');
    }

    try {
      const buffer = await this.projectAiService.getPrivateFile(specification.storagePath);
      
      res.setHeader('Content-Type', specification.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${specification.originalName}"`);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(buffer);
    } catch (error) {
      throw new NotFoundException('Impossible de charger le fichier');
    }
  }

  // =========================
  // AI ANALYSIS
  // =========================
  @Post(':id/ai-analysis')
  analyzeProject(@Param('id', ParseUUIDPipe) id: string) {
    return this.projectAiService.analyzeProject(id);
  }

  @Get(':id/ai-analysis')
  getProjectAnalyses(@Param('id', ParseUUIDPipe) id: string) {
    return this.projectAiService.getProjectAnalyses(id);
  }

  @Get(':id/ai-analysis/:analysisId')
  getAnalysis(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('analysisId', ParseUUIDPipe) analysisId: string,
  ) {
    return this.projectAiService.getAnalysis(id, analysisId);
  }
  // =========================
  // DOWNLOAD PRICE SCHEDULE PDF
  // =========================
  @Get(':id/ai-analysis/:analysisId/price-schedule/pdf')
  async downloadPriceSchedulePdf(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('analysisId', ParseUUIDPipe) analysisId: string,
    @Res() res: Response,
  ) {
    try {
      const pdfBuffer = await this.projectAiService.generatePriceSchedulePdf(analysisId, id);
      
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="Bordereau-Prix-${analysisId}.pdf"`);
      res.send(pdfBuffer);
    } catch (error) {
      throw new NotFoundException('Impossible de générer le bordereau de prix');
    }
  }
@Get(':id/employees/export')
async exportEmployees(
  @Param('id', ParseUUIDPipe) id: string,
  @Res() res: Response,  // ✅ plus de passthrough
): Promise<void> {
  const { buffer, filename } =
    await this.projectService.exportEmployeesToExcel(id);

  // Échappement du filename (RFC 6266)
  const asciiFilename = filename.replace(/[^\x20-\x7E]/g, '_');
  const encodedFilename = encodeURIComponent(filename);

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`,
  );
  res.setHeader('Content-Length', buffer.length.toString());
  res.setHeader('Cache-Control', 'no-store');

  // ✅ res.end() est plus fiable que StreamableFile + passthrough
  res.end(buffer);
}
@Get(':projectId/employees-cin-pdf')
async employeesCinPdf(@Param('projectId') projectId: string, @Res() res: Response) {
  const { buffer, filename } = await this.projectService.exportEmployeesCinPdf(projectId);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': buffer.length,
  });
  res.end(buffer);
}
@Get(':projectId/employees-without-cnss-cin-pdf')
async employeesWithoutCnssCinPdf(
    @Res() res: Response,
  @Param('projectId') projectId: string,
  @Query('employeeIds') employeeIds?: string, // ex: "id1,id2,id3"
  @Query('onlyWithoutCnss') onlyWithoutCnss?: string
) {
  const ids = employeeIds
    ? employeeIds.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;

  const { buffer, filename } = await this.projectService.exportEmployeesWithoutCnssCinPdf(
    projectId,
    {
      employeeIds: ids,
      onlyWithoutCnss: onlyWithoutCnss === 'true',
    },
  );

  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': buffer.length,
  });
  res.end(buffer);
}

}