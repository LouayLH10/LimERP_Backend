import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { get } from '@vercel/blob';
import 'pdfkit/standard-fonts/Helvetica';
import 'pdfkit/standard-fonts/HelveticaBold';
import 'pdfkit/standard-fonts/TimesBold';
import 'pdfkit/standard-fonts/TimesRoman';
import 'pdfkit/standard-fonts/TimesItalic';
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

  // ✅ Tri : Chef d'équipe (TEAM_LEADER) en premier, puis les autres par ordre alphabétique du poste
  const sortedAssignments = [...project.projectEmployees].sort((a, b) => {
    const posA = a.employee.position ?? '';
    const posB = b.employee.position ?? '';

    // Priorité 0 pour TEAM_LEADER, 1 pour les autres
    const priorityA = posA === 'TEAM_LEADER' ? 0 : 1;
    const priorityB = posB === 'TEAM_LEADER' ? 0 : 1;

    if (priorityA !== priorityB) return priorityA - priorityB;

    // À priorité égale : trier par label de qualification (alphabétique)
    const labelA = POSITION_LABELS[posA] || posA;
    const labelB = POSITION_LABELS[posB] || posB;
    const cmpPos = labelA.localeCompare(labelB, 'fr', { sensitivity: 'base' });
    if (cmpPos !== 0) return cmpPos;

    // Si même poste : trier par nom & prénom
    const nameA = `${(a.employee.lastName || '').toUpperCase()} ${a.employee.firstName || ''}`.trim();
    const nameB = `${(b.employee.lastName || '').toUpperCase()} ${b.employee.firstName || ''}`.trim();
    return nameA.localeCompare(nameB, 'fr', { sensitivity: 'base' });
  });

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

  // Configuration des colonnes
  sheet.columns = [
    { key: 'index', width: 6 },     // A : N°
    { key: 'name', width: 30 },     // B : Nom & Prénom
    { key: 'position', width: 22 }, // C : Qualification
    { key: 'phone', width: 18 },    // D : N° TEL
    { key: 'cin', width: 16 },      // E : CIN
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
    sheet.getCell('A1').font = { name: 'Times New Roman', size: 16, bold: true };
    sheet.getCell('A1').alignment = { horizontal: 'center' };
  }

  // --- 2. LIGNE 6 VIDE ---
  sheet.addRow([]);

  // --- 3. LIGNE 7 : Titre + Date + Client (exactement comme sur l'image) ---
  sheet.getRow(7).height = 22;

  const titleCell = sheet.getCell('A7');
  titleCell.value = 'Liste personnels';
  titleCell.font = { name: 'Times New Roman', size: 12, bold: true, italic: true };
  titleCell.alignment = { horizontal: 'left', vertical: 'middle' };

  // Date centrée dans le tableau
  sheet.mergeCells('C7:D7');
  const dateCell = sheet.getCell('C7');
  const today = new Date().toLocaleDateString('fr-FR');
  dateCell.value = `Date: ${today}`;
  dateCell.font = { name: 'Times New Roman', size: 11, bold: true, italic: true };
  dateCell.alignment = { horizontal: 'center', vertical: 'middle' };

  // Client à droite
  const clientCell = sheet.getCell('E7');
  clientCell.value = `Client : ${project.client?.companyName || 'N/A'}`;
  clientCell.font = { name: 'Times New Roman', size: 11, bold: true, italic: true };
  clientCell.alignment = { horizontal: 'right', vertical: 'middle' };

  // --- 4. LIGNE 8 : EN-TÊTES DU TABLEAU ---
  const headerRow = sheet.getRow(8);
  headerRow.values = ['N°', 'Nom & Prénom', 'Qualification', 'N° TEL', 'CIN'];
  headerRow.height = 30;

  headerRow.eachCell((cell) => {
    cell.font = { name: 'Times New Roman', size: 11, bold: true, italic: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFD9E2F3' }, // Bleu clair exact de la capture
    };
    cell.border = {
      top: { style: 'medium' },
      left: { style: 'medium' },
      bottom: { style: 'medium' },
      right: { style: 'medium' },
    };
  });

  // --- 5. LIGNES DE DONNÉES (à partir de la ligne 9) ---
  sortedAssignments.forEach((pe, index) => {
    const e = pe.employee;
    const rowNumber = 9 + index;
    const row = sheet.getRow(rowNumber);

    row.values = [
      index + 1,
      `${e.lastName.toUpperCase()} ${e.firstName}`,
      POSITION_LABELS[e.position] || e.position,
      e.phone || '',
      e.cinNumber || '',
    ];

    row.height = 28;

    // Appliquer le style à chaque cellule
    for (let col = 1; col <= 5; col++) {
      const cell = row.getCell(col);
      cell.font = {
        name: 'Times New Roman',
        size: 11,
        bold: col === 1 || col === 2 || col === 3, // N°, Nom, Qualification en gras (comme sur l'image)
        italic: col === 3, // Qualification en italique/gras
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'medium' },
        bottom: { style: 'thin' },
        right: { style: 'medium' },
      };
    }

    // Bordure supérieure medium sur la première ligne de données
    if (index === 0) {
      for (let col = 1; col <= 5; col++) {
        row.getCell(col).border = {
          ...row.getCell(col).border,
          top: { style: 'medium' },
        };
      }
    }

    // Bordure inférieure medium sur la dernière ligne de données
    if (index === sortedAssignments.length - 1) {
      for (let col = 1; col <= 5; col++) {
        row.getCell(col).border = {
          ...row.getCell(col).border,
          bottom: { style: 'medium' },
        };
      }
    }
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

async exportEmployeesCinPdf(projectId: string): Promise<{ buffer: Buffer; filename: string }> {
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

  if (!project) throw new NotFoundException('Projet introuvable.');

  const employees = project.projectEmployees.map((pe) => pe.employee);

  if (employees.length === 0) {
    throw new BadRequestException('Aucun employé dans ce projet.');
  }

  // ✅ Charger les buffers des images (Vercel Blob privé ou URL publique)
  const loadImageBuffer = async (url?: string | null): Promise<Buffer | null> => {
    if (!url || !url.trim()) return null;
    try {
      if (url.startsWith('https://') && url.includes('.blob.vercel-storage.com/')) {
        const result = await get(url, {
          access: 'private',
          token: this.getBlobToken(),
        });
        if (!result || result.statusCode !== 200 || !result.stream) return null;

        const chunks: Buffer[] = [];
        for await (const chunk of result.stream) {
          chunks.push(Buffer.from(chunk));
        }
        return Buffer.concat(chunks);
      }

      // URL publique classique
      const res = await fetch(url);
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      console.warn('[Project AI] Impossible de charger image CIN:', url, err);
      return null;
    }
  };

  // ✅ Précharger les images ; null si absente ou illisible
  const employeesWithImages: Array<{
    employee: any;
    front: Buffer | null;
    back: Buffer | null;
  }> = [];

  for (const employee of employees) {
    const [front, back] = await Promise.all([
      loadImageBuffer(employee.cinCardFrontImage),
      loadImageBuffer(employee.cinCardBackImage),
    ]);
    employeesWithImages.push({ employee, front, back });
  }

  // --- GÉNÉRATION PDF ---
  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    autoFirstPage: false,
  });

  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));

  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const PAGE_W = 595.28; // A4 portrait en points
    const PAGE_H = 841.89;
    const MARGIN = 36;
    const CONTENT_W = PAGE_W - MARGIN * 2;

    const EMPLOYEES_PER_PAGE = 3;
    const TOTAL_SLOTS = EMPLOYEES_PER_PAGE;

    // Layout d'un slot employé (1/3 de page)
    const HEADER_H = 40;
    const SLOT_AREA_H = (PAGE_H - MARGIN * 2 - HEADER_H) / TOTAL_SLOTS;
    const CARD_W = CONTENT_W * 0.46;          // largeur d'un rectangle CIN
    const CARD_H = CARD_W * 0.63;             // ratio carte d'identité (~85.6/54)
    const CARD_GAP = 16;

    // Style tableau : bordures fines dashed/pointillées entre les lignes
    const drawDashedLine = (y: number) => {
      doc.save();
      doc.strokeColor('#000000').lineWidth(0.8).dash(3, { space: 3 });
      doc.moveTo(MARGIN, y).lineTo(PAGE_W - MARGIN, y).stroke();
      doc.restore();
    };

    const drawPage = (pageIndex: number) => {
      doc.addPage();
      doc.font('Times-Roman').fontSize(11).fillColor('#000');

      // En-tête de page
      const title = 'Société Louay Industrie et Maintenance';
      doc.font('Times-Bold').fontSize(13).text(title, MARGIN, MARGIN, {
        width: CONTENT_W,
        align: 'center',
      });
      doc.font('Times-Roman').fontSize(10).text(
        `Projet : ${project.name}${project.client?.companyName ? ` — Client : ${project.client.companyName}` : ''}`,
        MARGIN,
        MARGIN + 16,
        { width: CONTENT_W, align: 'center' },
      );

      // Ligne pointillée supérieure
      drawDashedLine(MARGIN + HEADER_H - 8);

      const startIndex = pageIndex * EMPLOYEES_PER_PAGE;
      const pageEmployees = employeesWithImages.slice(
        startIndex,
        startIndex + EMPLOYEES_PER_PAGE,
      );

      pageEmployees.forEach((item, slotIdx) => {
        const slotTop = MARGIN + HEADER_H + slotIdx * SLOT_AREA_H;
        const slotBottom = slotTop + SLOT_AREA_H;

        // Infos employé
        const e = item.employee;
        const label =
          `${(e.lastName || '').toUpperCase()} ${e.firstName || ''}`.trim() +
          (e.position ? ` — ${POSITION_LABELS?.[e.position] || e.position}` : '');
        const cinLabel = e.cinNumber ? `CIN N° ${e.cinNumber}` : '';

        doc
          .font('Times-Bold')
          .fontSize(11)
          .fillColor('#000')
          .text(label, MARGIN + 4, slotTop + 6, {
            width: CONTENT_W - 8,
            align: 'left',
          });

        if (cinLabel) {
          doc
            .font('Times-Roman')
            .fontSize(9)
            .fillColor('#333')
            .text(cinLabel, MARGIN + 4, slotTop + 20, {
              width: CONTENT_W - 8,
              align: 'right',
            });
        }

        // Images : 2 rectangles côte à côte (front / back)
        const imagesTop = slotTop + 32;
        const totalImgsW = CARD_W * 2 + CARD_GAP;
        const leftX = MARGIN + (CONTENT_W - totalImgsW) / 2;

        const drawCard = (
          buf: Buffer | null,
          x: number,
          y: number,
          caption: string,
        ) => {
          const availableH = slotBottom - y - 14;
          const finalH = Math.min(CARD_H, availableH);
          const finalW = (finalH / CARD_H) * CARD_W;

          doc
            .save()
            .rect(x, y, finalW, finalH)
            .strokeColor('#000000')
            .lineWidth(1.2)
            .stroke()
            .restore();

          if (buf) {
            try {
              doc.image(buf, x + 2, y + 2, {
                fit: [finalW - 4, finalH - 4],
                align: 'center',
                valign: 'center',
              });
            } catch (err) {
              console.warn('[Project AI] Image CIN illisible:', err);
              doc
                .font('Times-Italic')
                .fontSize(8)
                .fillColor('#999')
                .text('Image non disponible', x, y + finalH / 2 - 4, {
                  width: finalW,
                  align: 'center',
                });
            }
          } else {
            // ✅ Pas d'image → cadre vide avec mention
            doc
              .font('Times-Italic')
              .fontSize(8)
              .fillColor('#999')
              .text('Image non disponible', x, y + finalH / 2 - 4, {
                width: finalW,
                align: 'center',
              });
          }

          doc
            .font('Times-Italic')
            .fontSize(7.5)
            .fillColor('#555')
            .text(caption, x, y + finalH + 2, {
              width: finalW,
              align: 'center',
            });
        };

        drawCard(item.front, leftX, imagesTop, 'Recto CIN');
        drawCard(item.back, leftX + CARD_W + CARD_GAP, imagesTop, 'Verso CIN');

        // Ligne pointillée de séparation entre slots
        drawDashedLine(slotBottom - 4);
      });
    };

    const totalPages = Math.ceil(
      employeesWithImages.length / EMPLOYEES_PER_PAGE,
    );
    for (let p = 0; p < totalPages; p++) drawPage(p);

    doc.end();
  });

  const safeName = project.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '_')
    .slice(0, 50) || 'projet';
  const dateStr = new Date().toISOString().slice(0, 10);

  return {
    buffer: pdfBuffer,
    filename: `CIN_Employes_${safeName}_${dateStr}.pdf`,
  };
}
async exportEmployeesWithoutCnssCinPdf(
  projectId: string,
  options?: {
    employeeIds?: string[];      // ✅ sélection personnalisée par IDs
    onlyWithoutCnss?: boolean;   // ✅ true = uniquement ceux sans CNSS ; false/undefined = tous les IDs fournis
  },
): Promise<{ buffer: Buffer; filename: string }> {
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

  if (!project) throw new NotFoundException('Projet introuvable.');

  const selectedIds = options?.employeeIds;
  const onlyWithoutCnss = options?.onlyWithoutCnss === true;

  // ✅ Type guard : garantit que les deux champs CIN sont des string non vides
  type EmployeeCandidate = any & {
    cinCardFrontImage: string;
    cinCardBackImage: string;
  };

  const candidates: EmployeeCandidate[] = project.projectEmployees
    .map((pe) => pe.employee)
    .filter((e): e is EmployeeCandidate => {
      // 1) Sélection personnalisée par IDs (si fournie)
      if (selectedIds && selectedIds.length > 0) {
        if (!selectedIds.includes(e.id)) return false;
      }

      // 2) Filtre CNSS optionnel
      if (onlyWithoutCnss) {
        const hasNoCnss =
          !e.cnssNumber || String(e.cnssNumber).trim().length === 0;
        if (!hasNoCnss) return false;
      }

      // 3) Les deux images CIN doivent être présentes
      return (
        typeof e.cinCardFrontImage === 'string' &&
        e.cinCardFrontImage.trim().length > 0 &&
        typeof e.cinCardBackImage === 'string' &&
        e.cinCardBackImage.trim().length > 0
      );
    });

  if (candidates.length === 0) {
    throw new BadRequestException(
      selectedIds && selectedIds.length > 0
        ? "Aucun employé sélectionné ne possède les deux images de carte CIN (recto et verso)."
        : "Aucun employé du projet ne possède les deux images de carte CIN (recto et verso).",
    );
  }

  // ✅ Charger les buffers des images (Vercel Blob privé ou URL publique)
  const loadImageBuffer = async (url: string): Promise<Buffer | null> => {
    try {
      if (url.startsWith('https://') && url.includes('.blob.vercel-storage.com/')) {
        const result = await get(url, {
          access: 'private',
          token: this.getBlobToken(),
        });
        if (!result || result.statusCode !== 200 || !result.stream) return null;

        const chunks: Buffer[] = [];
        for await (const chunk of result.stream) {
          chunks.push(Buffer.from(chunk));
        }
        return Buffer.concat(chunks);
      }

      // URL publique classique
      const res = await fetch(url);
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      console.warn('[Project AI] Impossible de charger image CIN:', url, err);
      return null;
    }
  };

  // Précharger toutes les images ; si une face manque au chargement → on ignore l'employé
  const employeesWithImages: Array<{
    employee: EmployeeCandidate;
    front: Buffer;
    back: Buffer;
  }> = [];

  for (const employee of candidates) {
    const [front, back] = await Promise.all([
      loadImageBuffer(employee.cinCardFrontImage),
      loadImageBuffer(employee.cinCardBackImage),
    ]);
    if (front && back) {
      employeesWithImages.push({ employee, front, back });
    }
  }

  if (employeesWithImages.length === 0) {
    throw new BadRequestException(
      'Impossible de charger les images CIN des employés sélectionnés.',
    );
  }

  // --- GÉNÉRATION PDF ---
  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    autoFirstPage: false,
  });

  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));

  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const PAGE_W = 595.28; // A4 portrait en points
    const PAGE_H = 841.89;
    const MARGIN = 36;
    const CONTENT_W = PAGE_W - MARGIN * 2;

    const EMPLOYEES_PER_PAGE = 3;
    const TOTAL_SLOTS = EMPLOYEES_PER_PAGE;

    // Layout d'un slot employé (1/3 de page)
    const HEADER_H = 40;
    const SLOT_AREA_H = (PAGE_H - MARGIN * 2 - HEADER_H) / TOTAL_SLOTS;
    const CARD_W = CONTENT_W * 0.46;          // largeur d'un rectangle CIN
    const CARD_H = CARD_W * 0.63;             // ratio carte d'identité (~85.6/54)
    const CARD_GAP = 16;

    // Style tableau : bordures fines dashed/pointillées entre les lignes
    const drawDashedLine = (y: number) => {
      doc.save();
      doc.strokeColor('#000000').lineWidth(0.8).dash(3, { space: 3 });
      doc.moveTo(MARGIN, y).lineTo(PAGE_W - MARGIN, y).stroke();
      doc.restore();
    };

    const drawPage = (pageIndex: number) => {
      doc.addPage();
      doc.font('Times-Roman').fontSize(11).fillColor('#000');

      // En-tête de page
      const title = 'Société Louay Industrie et Maintenance';
      doc.font('Times-Bold').fontSize(13).text(title, MARGIN, MARGIN, {
        width: CONTENT_W,
        align: 'center',
      });
      doc.font('Times-Roman').fontSize(10).text(
        `Projet : ${project.name}${project.client?.companyName ? ` — Client : ${project.client.companyName}` : ''}`,
        MARGIN,
        MARGIN + 16,
        { width: CONTENT_W, align: 'center' },
      );

      // Ligne pointillée supérieure
      drawDashedLine(MARGIN + HEADER_H - 8);

      const startIndex = pageIndex * EMPLOYEES_PER_PAGE;
      const pageEmployees = employeesWithImages.slice(
        startIndex,
        startIndex + EMPLOYEES_PER_PAGE,
      );

      pageEmployees.forEach((item, slotIdx) => {
        const slotTop = MARGIN + HEADER_H + slotIdx * SLOT_AREA_H;
        const slotBottom = slotTop + SLOT_AREA_H;

        // Infos employé
        const e = item.employee;
        const label =
          `${(e.lastName || '').toUpperCase()} ${e.firstName || ''}`.trim() +
          (e.position ? ` — ${POSITION_LABELS?.[e.position] || e.position}` : '');
        const cinLabel = e.cinNumber ? `CIN N° ${e.cinNumber}` : '';

        doc
          .font('Times-Bold')
          .fontSize(11)
          .fillColor('#000')
          .text(label, MARGIN + 4, slotTop + 6, {
            width: CONTENT_W - 8,
            align: 'left',
          });

        if (cinLabel) {
          doc
            .font('Times-Roman')
            .fontSize(9)
            .fillColor('#333')
            .text(cinLabel, MARGIN + 4, slotTop + 20, {
              width: CONTENT_W - 8,
              align: 'right',
            });
        }

        // Images : 2 rectangles côte à côte (front / back)
        const imagesTop = slotTop + 32;
        const totalImgsW = CARD_W * 2 + CARD_GAP;
        const leftX = MARGIN + (CONTENT_W - totalImgsW) / 2;

        const drawCard = (
          buf: Buffer,
          x: number,
          y: number,
          caption: string,
        ) => {
          const availableH = slotBottom - y - 14;
          const finalH = Math.min(CARD_H, availableH);
          const finalW = (finalH / CARD_H) * CARD_W;

          doc
            .save()
            .rect(x, y, finalW, finalH)
            .strokeColor('#000000')
            .lineWidth(1.2)
            .stroke()
            .restore();

          try {
            doc.image(buf, x + 2, y + 2, {
              fit: [finalW - 4, finalH - 4],
              align: 'center',
              valign: 'center',
            });
          } catch (err) {
            console.warn('[Project AI] Image CIN illisible:', err);
          }

          doc
            .font('Times-Italic')
            .fontSize(7.5)
            .fillColor('#555')
            .text(caption, x, y + finalH + 2, {
              width: finalW,
              align: 'center',
            });
        };

        drawCard(item.front, leftX, imagesTop, 'Recto CIN');
        drawCard(item.back, leftX + CARD_W + CARD_GAP, imagesTop, 'Verso CIN');

        // Ligne pointillée de séparation entre slots
        drawDashedLine(slotBottom - 4);
      });
    };

    const totalPages = Math.ceil(
      employeesWithImages.length / EMPLOYEES_PER_PAGE,
    );
    for (let p = 0; p < totalPages; p++) drawPage(p);

    doc.end();
  });

  const safeName = project.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '_')
    .slice(0, 50) || 'projet';
  const dateStr = new Date().toISOString().slice(0, 10);

  return {
    buffer: pdfBuffer,
    filename: `CIN_Employes_${safeName}_${dateStr}.pdf`,
  };
}
private getBlobToken(): string {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    throw new InternalServerErrorException(
      "Le token BLOB_READ_WRITE_TOKEN n'est pas configuré dans le fichier .env.",
    );
  }
  return token;
}
}