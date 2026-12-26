import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import ExcelJS from 'exceljs';

// Map pour traduire les enums Prisma en français (Qualification)
const POSITION_LABELS: Record<string, string> = {
  TEAM_LEADER: "Chef d'équipe",
  ENGINEER: 'Ingénieur',
  TECHNICIAN: 'Technicien',
  WELDER: 'Soudeur',
  MECHANIC: 'Mécanicien',
  BOILERMAKER: 'Chaudronnier',
  PIPEFITTER: 'Tuyauteur',
  HSE_OFFICER: 'HSE',
  HELPER: "Aide / Main-d'œuvre",
  ELECTRICIAN: 'Electricien',
  STOREKEEPER: 'Magasinier',
  LOGISTICS_MANAGER: 'Responsable logistique',
  SALES_REPRESENTATIVE: 'Commercial',
  SUPERVISOR: 'Superviseur',
  ASSEMBLER: 'Monteur',
};

@Injectable()
export class ProjectService {
  constructor(private readonly prisma: PrismaService) {}

  async create(createProjectDto: CreateProjectDto) {
    const {
      name, description, location, daNumber, startDate, endDate, clientId,
      employeeIds = [], consommablesResponsible, manutentionPercentage,
      durationDays, employeeDailyRate,
    } = createProjectDto;

    const client = await this.prisma.client.findUnique({ where: { id: clientId } });
    if (!client) throw new NotFoundException('Client not found');

    const parsedStartDate = startDate ? new Date(startDate) : undefined;
    const parsedEndDate = endDate ? new Date(endDate) : undefined;

    if (parsedStartDate && parsedEndDate && parsedEndDate < parsedStartDate) {
      throw new BadRequestException('End date cannot be before start date');
    }

    if (new Set(employeeIds).size !== employeeIds.length) {
      throw new BadRequestException('A team member cannot be assigned more than once');
    }

    if (employeeIds.length > 0) {
      const employees = await this.prisma.employee.findMany({
        where: { id: { in: employeeIds }, isActive: true },
        select: { id: true },
      });
      if (employees.length !== employeeIds.length) {
        throw new BadRequestException('One or more team members do not exist or are inactive');
      }
    }

    return this.prisma.project.create({
      data: {
        name, description, location, daNumber: daNumber || null,
        startDate: parsedStartDate, endDate: parsedEndDate,
        consommablesResponsible: consommablesResponsible || null,
        manutentionPercentage: manutentionPercentage ?? null,
        durationDays: durationDays ?? null, employeeDailyRate: employeeDailyRate ?? null,
        client: { connect: { id: clientId } },
        projectEmployees: {
          create: employeeIds.map((employeeId) => ({
            employee: { connect: { id: employeeId } },
            isProjectManager: false,
          })),
        },
      },
      include: { client: true, projectEmployees: { include: { employee: true } } },
    });
  }

  async findAll() {
    return this.prisma.project.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        client: true,
        projectEmployees: { include: { employee: true } },
        _count: { select: { quotes: true, orders: true, deliveries: true, invoices: true } },
      },
    });
  }

  async findOne(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        client: true,
        projectEmployees: { include: { employee: true } },
        quotes: { orderBy: { createdAt: 'desc' } },
        orders: { orderBy: { createdAt: 'desc' } },
        deliveries: { orderBy: { createdAt: 'desc' } },
        invoices: { orderBy: { createdAt: 'desc' } },
        specification: true,
        aiAnalyses: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  async update(id: string, updateProjectDto: UpdateProjectDto) {
    const existingProject = await this.prisma.project.findUnique({ 
      where: { id },
      include: { projectEmployees: true } // 👈 Nécessaire pour comparer l'ancienne équipe
    });
    
    if (!existingProject) throw new NotFoundException('Project not found');

    const {
      name, description, location, daNumber, startDate, endDate, clientId,
      consommablesResponsible, manutentionPercentage, durationDays, employeeDailyRate,
      employeeIds, // 👈 On récupère la nouvelle liste d'employés
    } = updateProjectDto;

    if (clientId && clientId !== existingProject.clientId) {
      const client = await this.prisma.client.findUnique({ where: { id: clientId } });
      if (!client) throw new NotFoundException('Client not found');
    }

    // Validation de la nouvelle équipe si elle est fournie
    if (employeeIds && employeeIds.length > 0) {
      if (new Set(employeeIds).size !== employeeIds.length) {
        throw new BadRequestException('A team member cannot be assigned more than once');
      }
      const employees = await this.prisma.employee.findMany({
        where: { id: { in: employeeIds }, isActive: true },
        select: { id: true },
      });
      if (employees.length !== employeeIds.length) {
        throw new BadRequestException('One or more team members do not exist or are inactive');
      }
    }

    const finalStartDate = startDate !== undefined ? (startDate ? new Date(startDate) : null) : existingProject.startDate;
    const finalEndDate = endDate !== undefined ? (endDate ? new Date(endDate) : null) : existingProject.endDate;

    if (finalStartDate && finalEndDate && finalEndDate < finalStartDate) {
      throw new BadRequestException('End date cannot be before start date');
    }

    return this.prisma.project.update({
      where: { id },
      data: {
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
        ...(location !== undefined && { location }),
        ...(daNumber !== undefined && { daNumber: daNumber || null }),
        ...(consommablesResponsible !== undefined && { consommablesResponsible: consommablesResponsible || null }),
        ...(manutentionPercentage !== undefined && { manutentionPercentage: manutentionPercentage ?? null }),
        ...(durationDays !== undefined && { durationDays: durationDays ?? null }),
        ...(employeeDailyRate !== undefined && { employeeDailyRate: employeeDailyRate ?? null }),
        ...(startDate !== undefined && { startDate: finalStartDate }),
        ...(endDate !== undefined && { endDate: finalEndDate }),
        ...(clientId !== undefined && { client: { connect: { id: clientId } } }),
        
        // 👇 GESTION DE L'ÉQUIPE (AJOUT / SUPPRESSION)
        ...(employeeIds !== undefined && {
          projectEmployees: {
            // 1. Supprimer les employés qui ne sont plus dans la liste
            deleteMany: {
              employeeId: { notIn: employeeIds },
            },
            // 2. Ajouter les nouveaux (ignorer ceux qui existent déjà)
            create: employeeIds
              .filter(
                (empId) =>
                  !existingProject.projectEmployees.some(
                    (pe) => pe.employeeId === empId,
                  ),
              )
              .map((empId) => ({
                employee: { connect: { id: empId } },
                isProjectManager: false, // À adapter si vous gérez le chef de projet
              })),
          },
        }),
      },
      include: { 
        client: true, 
        projectEmployees: { include: { employee: true } } 
      },
    });
  }

  async remove(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { _count: { select: { quotes: true, orders: true, deliveries: true, invoices: true } } },
    });
    if (!project) throw new NotFoundException('Project not found');
    if (project._count.quotes > 0 || project._count.orders > 0 || project._count.deliveries > 0 || project._count.invoices > 0) {
      throw new BadRequestException('This project cannot be deleted because it is already associated with commercial documents.');
    }
    return this.prisma.project.delete({ where: { id } });
  }

  /**
   * Exporte la liste des employés au format Excel avec en-tête image
   */
async exportEmployeesToExcel(projectId: string): Promise<{ buffer: Buffer; filename: string }> {
  const project = await this.prisma.project.findUnique({
    where: { id: projectId },
    include: {
      client: true,
      projectEmployees: {
        include: { employee: true },
        orderBy: { assignedAt: 'asc' },
      },
    },
  });

  if (!project) throw new NotFoundException('Project not found');

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Liste Personnel', {
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  // ✅ Configuration des colonnes (largeurs adaptées au document de référence)
  sheet.columns = [
    { key: 'index', width: 6 },      // A : N°
    { key: 'name', width: 35 },      // B : Nom & Prénom
    { key: 'position', width: 25 },  // C : Qualification
    { key: 'phone', width: 20 },     // D : N° TEL
    { key: 'cin', width: 18 },       // E : CIN
  ];

  // --- 1. EN-TÊTE IMAGE ---
  try {
    const response = await fetch('https://i.ibb.co/MDw14gcg/entete.png');
    if (!response.ok) throw new Error('Image fetch failed');
    const arrayBuffer = await response.arrayBuffer();
    const imageBuffer = Buffer.from(arrayBuffer);

    const imageId = workbook.addImage({
      buffer: imageBuffer as any,
      extension: 'png',
    });

    sheet.mergeCells('A1:E5');
    sheet.addImage(imageId, {
      tl: { col: 0, row: 0 },
      br: { col: 5, row: 5 },
      editAs: 'oneCell',
    } as any);

    for (let i = 1; i <= 5; i++) {
      sheet.getRow(i).height = 25;
    }
  } catch (error) {
    console.warn("Impossible de charger l'image d'en-tête :", error);
    sheet.mergeCells('A1:E1');
    sheet.getCell('A1').value = 'SOCIETE LOUAY INDUSTRIE ET MAINTENANCE';
    sheet.getCell('A1').font = { name: 'Arial', size: 16, bold: true };
    sheet.getCell('A1').alignment = { horizontal: 'center' };
  }

  // --- 2. LIGNE 6 VIDE ---
  sheet.addRow([]);

  // --- 3. LIGNE 7 : Liste personnels | Client | Date ---
  // ✅ Fusion A7:C7 pour "Liste personnels" (comme dans le document)
  sheet.mergeCells('A7:C7');
  const titleCell = sheet.getCell('A7');
  titleCell.value = 'Liste personnels';
  titleCell.font = { name: 'Arial', size: 12, bold: true, underline: true };
  titleCell.alignment = { horizontal: 'left', vertical: 'middle' };

  // ✅ Client au centre (D7)
  const clientCell = sheet.getCell('D7');
  clientCell.value = `Client : ${project.client?.companyName || 'N/A'}`;
  clientCell.font = { name: 'Arial', size: 11, bold: true };
  clientCell.alignment = { horizontal: 'center', vertical: 'middle' };

  // ✅ Date à droite (E7)
  const dateCell = sheet.getCell('E7');
  const today = new Date().toLocaleDateString('fr-FR');
  dateCell.value = `Date: ${today}`;
  dateCell.font = { name: 'Arial', size: 11, italic: true };
  dateCell.alignment = { horizontal: 'right', vertical: 'middle' };

  sheet.getRow(7).height = 22;

  // --- 4. LIGNE 8 : EN-TÊTES DU TABLEAU ---
  const headerRow = sheet.getRow(8);
  headerRow.values = ['N°', 'Nom & Prénom', 'Qualification', 'N° TEL', 'CIN'];

  headerRow.eachCell((cell) => {
    cell.font = { name: 'Arial', size: 11, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
    // ✅ Fond gris clair pour distinguer l'en-tête (optionnel, mais courant)
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE7E6E6' },
    };
  });

  headerRow.height = 30;

  // --- 5. LIGNES DE DONNÉES (à partir de la ligne 9) ---
  project.projectEmployees.forEach((pe, index) => {
    const e = pe.employee;
    const row = sheet.addRow([
      index + 1,
      `${e.lastName.toUpperCase()} ${e.firstName}`,
      POSITION_LABELS[e.position] || e.position,
      e.phone || '',
      e.cinNumber || '',
    ]);

    row.eachCell((cell) => {
      cell.font = { name: 'Arial', size: 11 };
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
    });

    // ✅ N° centré
    row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    // ✅ TEL centré (comme dans le document)
    row.getCell(4).alignment = { horizontal: 'center', vertical: 'middle' };
    // ✅ CIN centré
    row.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };

    row.height = 20;
  });

  // --- 6. GÉNÉRATION DU FICHIER ---
  const safeName = project.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '_')
    .slice(0, 50) || 'projet';
  const dateStr = new Date().toISOString().slice(0, 10);

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    filename: `Liste_Personnel_${safeName}_${dateStr}.xlsx`,
  };
}
}