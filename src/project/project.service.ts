import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import ExcelJS from 'exceljs';

@Injectable()
export class ProjectService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create a new project with its team
   */
  async create(createProjectDto: CreateProjectDto) {
    const {
      name,
      description,
      location,
      daNumber,
      startDate,
      endDate,
      clientId,
      employeeIds = [],
      consommablesResponsible,
      manutentionPercentage,
      durationDays,
      employeeDailyRate,
    } = createProjectDto;

    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
    });

    if (!client) {
      throw new NotFoundException('Client not found');
    }

    const parsedStartDate = startDate ? new Date(startDate) : undefined;
    const parsedEndDate = endDate ? new Date(endDate) : undefined;

    if (parsedStartDate && parsedEndDate && parsedEndDate < parsedStartDate) {
      throw new BadRequestException('End date cannot be before start date');
    }

    if (new Set(employeeIds).size !== employeeIds.length) {
      throw new BadRequestException(
        'A team member cannot be assigned more than once',
      );
    }

    if (employeeIds.length > 0) {
      const employees = await this.prisma.employee.findMany({
        where: {
          id: { in: employeeIds },
          isActive: true,
        },
        select: { id: true },
      });

      if (employees.length !== employeeIds.length) {
        throw new BadRequestException(
          'One or more team members do not exist or are inactive',
        );
      }
    }

    return this.prisma.project.create({
      data: {
        name,
        description,
        location,
        daNumber: daNumber || null,
        startDate: parsedStartDate,
        endDate: parsedEndDate,

        consommablesResponsible: consommablesResponsible || null,
        manutentionPercentage: manutentionPercentage ?? null,
        durationDays: durationDays ?? null,
        employeeDailyRate: employeeDailyRate ?? null,

        client: {
          connect: { id: clientId },
        },

        projectEmployees: {
          create: employeeIds.map((employeeId) => ({
            employee: {
              connect: { id: employeeId },
            },
            isProjectManager: false,
          })),
        },
      },
      include: {
        client: true,
        projectEmployees: {
          include: {
            employee: true,
          },
        },
      },
    });
  }

  /**
   * Get all projects
   */
  async findAll() {
    return this.prisma.project.findMany({
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        client: true,
        projectEmployees: {
          include: {
            employee: true,
          },
        },
        _count: {
          select: {
            quotes: true,
            orders: true,
            deliveries: true,
            invoices: true,
          },
        },
      },
    });
  }

  /**
   * Get one project
   */
  async findOne(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        client: true,
        projectEmployees: {
          include: {
            employee: true,
          },
        },
        quotes: {
          orderBy: { createdAt: 'desc' },
        },
        orders: {
          orderBy: { createdAt: 'desc' },
        },
        deliveries: {
          orderBy: { createdAt: 'desc' },
        },
        invoices: {
          orderBy: { createdAt: 'desc' },
        },
        specification: true,
        aiAnalyses: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    return project;
  }

  /**
   * Update a project
   */
  async update(id: string, updateProjectDto: UpdateProjectDto) {
    const existingProject = await this.prisma.project.findUnique({
      where: { id },
    });

    if (!existingProject) {
      throw new NotFoundException('Project not found');
    }

    const {
      name,
      description,
      location,
      daNumber,
      startDate,
      endDate,
      clientId,
      consommablesResponsible,
      manutentionPercentage,
      durationDays,
      employeeDailyRate,
    } = updateProjectDto;

    if (clientId && clientId !== existingProject.clientId) {
      const client = await this.prisma.client.findUnique({
        where: { id: clientId },
      });

      if (!client) {
        throw new NotFoundException('Client not found');
      }
    }

    const finalStartDate =
      startDate !== undefined
        ? startDate
          ? new Date(startDate)
          : null
        : existingProject.startDate;

    const finalEndDate =
      endDate !== undefined
        ? endDate
          ? new Date(endDate)
          : null
        : existingProject.endDate;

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

        ...(consommablesResponsible !== undefined && {
          consommablesResponsible: consommablesResponsible || null,
        }),
        ...(manutentionPercentage !== undefined && {
          manutentionPercentage: manutentionPercentage ?? null,
        }),
        ...(durationDays !== undefined && {
          durationDays: durationDays ?? null,
        }),
        ...(employeeDailyRate !== undefined && {
          employeeDailyRate: employeeDailyRate ?? null,
        }),

        ...(startDate !== undefined && { startDate: finalStartDate }),
        ...(endDate !== undefined && { endDate: finalEndDate }),

        ...(clientId !== undefined && {
          client: {
            connect: { id: clientId },
          },
        }),
      },
      include: {
        client: true,
        projectEmployees: {
          include: {
            employee: true,
          },
        },
      },
    });
  }

  /**
   * Delete a project
   */
  async remove(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            quotes: true,
            orders: true,
            deliveries: true,
            invoices: true,
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    if (
      project._count.quotes > 0 ||
      project._count.orders > 0 ||
      project._count.deliveries > 0 ||
      project._count.invoices > 0
    ) {
      throw new BadRequestException(
        'This project cannot be deleted because it is already associated with commercial documents.',
      );
    }

    return this.prisma.project.delete({
      where: { id },
    });
  }

  /**
   * Exporte la liste des employés d'un projet au format Excel (.xlsx)
   *
   * Stratégie de styling : on cible les colonnes par leur index 1-based
   * (constante `COL`) plutôt que via `sheet.getColumn(key).number`, dont le
   * typage varie selon les versions d'ExcelJS (`Partial<Column> & ColumnExtension`).
   */
  async exportEmployeesToExcel(projectId: string): Promise<{
    buffer: Buffer;
    filename: string;
  }> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        client: true,
        projectEmployees: {
          include: {
            employee: {
              include: {
                // ✅ Le modèle User n'a pas de champ `name` → on utilise
                // firstName / lastName / email (adaptez selon votre schéma réel)
                addedBy: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                  },
                },
              },
            },
          },
          orderBy: { assignedAt: 'asc' },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'LIM ERP';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Employés', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    // ===== Colonnes (1-based) — source de vérité unique =====
    const COL = {
      INDEX: 1,
      FIRSTNAME: 2,
      LASTNAME: 3,
      POSITION: 4,
      EMAIL: 5,
      PHONE: 6,
      CNSS: 7,
      CIN: 8,
      DAILY_RATE: 9,
      IS_ACTIVE: 10,
      IS_PROJECT_MANAGER: 11,
      ASSIGNED_AT: 12,
      ADDED_BY: 13,
      CREATED_AT: 14,
    } as const;

    // ===== Définition des colonnes (ordre aligné sur COL) =====
    sheet.columns = [
      { header: 'N°', key: 'index', width: 6 },
      { header: 'Prénom', key: 'firstName', width: 18 },
      { header: 'Nom', key: 'lastName', width: 18 },
      { header: 'Poste', key: 'position', width: 22 },
      { header: 'Email', key: 'email', width: 30 },
      { header: 'Téléphone', key: 'phone', width: 18 },
      { header: 'N° CNSS', key: 'cnssNumber', width: 18 },
      { header: 'N° CIN', key: 'cinNumber', width: 18 },
      { header: 'Tarif journalier (TND)', key: 'dailyRate', width: 20 },
      { header: 'Actif', key: 'isActive', width: 10 },
      { header: "Chef d'équipe projet", key: 'isProjectManager', width: 18 },
      { header: 'Affecté le', key: 'assignedAt', width: 14 },
      { header: 'Ajouté par', key: 'addedBy', width: 22 },
      { header: 'Embauche le', key: 'createdAt', width: 14 },
    ];

    // ===== Style de l'en-tête =====
    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1F2937' },
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
    headerRow.height = 24;

    // ===== Lignes de données =====
    const formatDate = (value: Date | null | undefined): string =>
      value ? new Date(value).toLocaleDateString('fr-FR') : '';

    // ✅ Helper : nom complet de l'utilisateur "addedBy"
    const formatUserName = (
      user:
        | { firstName?: string | null; lastName?: string | null; email?: string | null }
        | null
        | undefined,
    ): string => {
      if (!user) return '';
      const fullName = [user.firstName, user.lastName]
        .filter(Boolean)
        .join(' ')
        .trim();
      return fullName || user.email || '';
    };

    project.projectEmployees.forEach((pe, index) => {
      const e = pe.employee;
      sheet.addRow({
        index: index + 1,
        firstName: e.firstName,
        lastName: e.lastName,
        position: e.position,
        email: e.email ?? '',
        phone: e.phone ?? '',
        cnssNumber: e.cnssNumber ?? '',
        cinNumber: e.cinNumber ?? '',
        dailyRate: e.dailyRate != null ? Number(e.dailyRate) : '',
        isActive: e.isActive ? 'Oui' : 'Non',
        isProjectManager: pe.isProjectManager ? 'Oui' : 'Non',
        assignedAt: formatDate(pe.assignedAt),
        addedBy: formatUserName(e.addedBy),
        createdAt: formatDate(e.createdAt),
      });
    });

    // ===== Styling des lignes de données =====
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      row.alignment = { vertical: 'middle' };

      if (rowNumber % 2 === 0) {
        row.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
      }

      [
        COL.INDEX,
        COL.IS_ACTIVE,
        COL.IS_PROJECT_MANAGER,
        COL.ASSIGNED_AT,
        COL.CREATED_AT,
      ].forEach((colNumber) => {
        row.getCell(colNumber).alignment = { horizontal: 'center' };
      });

      // Format monétaire
      const rateCell = row.getCell(COL.DAILY_RATE);
      if (typeof rateCell.value === 'number') {
        rateCell.numFmt = '#,##0.000 "DT"';
      }
    });

    // ===== Auto-filter =====
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: sheet.columnCount },
    };

    // ===== Ligne de totaux =====
    const totalRow = sheet.addRow({
      firstName: `Total : ${project.projectEmployees.length} employé(s)`,
    });
    totalRow.font = { bold: true, italic: true };
    totalRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE2E8F0' },
    };

    // ===== Génération du buffer =====
    const arrayBuffer = await workbook.xlsx.writeBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Nom de fichier sécurisé
    const safeName =
      project.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9-_]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 50) || 'projet';

    const dateStr = new Date().toISOString().slice(0, 10);

    return {
      buffer,
      filename: `Employes_${safeName}_${dateStr}.xlsx`,
    };
  }
}