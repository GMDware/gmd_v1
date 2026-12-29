import prisma from '@/lib/db/prisma';
import { PublicationStatus } from '@prisma/client';
import { AuthService } from './auth.service';
import { TechnologyService } from './technology.service';
import { isDatabaseReachable } from '@/lib/db/data-store';
import { INITIAL_SEED_DATA } from '@/lib/db/seed-data';

export interface ProjectFilterOptions {
  status?: PublicationStatus;
  categoryId?: string;
  categorySlug?: string;
  isFeatured?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export class ProjectService {
  /**
   * Auto-seed baseline projects from INITIAL_SEED_DATA into database if project count is 0
   */
  static async autoSeedIfEmpty() {
    try {
      // Ensure categories exist
      const categoryMap = new Map<string, string>();
      for (const cat of INITIAL_SEED_DATA.projectCategories) {
        const createdCat = await prisma.projectCategory.upsert({
          where: { slug: cat.slug },
          update: { name: cat.name },
          create: { name: cat.name, slug: cat.slug, order: cat.order },
        });
        categoryMap.set(cat.id, createdCat.id);
        categoryMap.set(cat.slug, createdCat.id);
      }

      // Ensure technologies exist
      const techMap = new Map<string, string>();
      for (const tech of INITIAL_SEED_DATA.technologies) {
        const createdTech = await prisma.technology.upsert({
          where: { slug: tech.slug },
          update: { name: tech.name },
          create: {
            name: tech.name,
            slug: tech.slug,
            category: tech.category,
            description: tech.description,
            isFeatured: tech.isFeatured,
            displayOrder: tech.displayOrder,
          },
        });
        techMap.set(tech.id, createdTech.id);
        techMap.set(tech.slug, createdTech.id);
      }

      // Seed only real flagship products; demo seed entries stay out of the live DB.
      const LIVE_SEED_SLUGS = new Set(['benaa-platform', 'naja-app']);
      for (const p of INITIAL_SEED_DATA.projects.filter((x) => LIVE_SEED_SLUGS.has(x.slug))) {
        try {
          const existing = await prisma.project.findFirst({
            where: { slug: p.slug, deletedAt: null },
          });

          let heroImageId: string | undefined;
          if ((p as any).heroImageUrl) {
            const url = (p as any).heroImageUrl as string;
            const media = await prisma.mediaAsset.upsert({
              where: { storageKey: url },
              update: { storageUrl: url },
              create: {
                fileName: url.split('/').pop() || 'project.png',
                originalName: url.split('/').pop() || 'project.png',
                mimeType: 'image/png',
                sizeBytes: 0,
                storageKey: url,
                storageUrl: url,
                provider: 'local',
                altText: p.title,
              },
            });
            heroImageId = media.id;
          }

          if (existing) {
            if (heroImageId && !existing.heroImageId) {
              await prisma.project.update({ where: { id: existing.id }, data: { heroImageId } });
            }
            continue;
          }

          const resolvedCategoryId =
            categoryMap.get(p.categoryId) ||
            categoryMap.get((p as any).categorySlug) ||
            Array.from(categoryMap.values())[0];
          const resolvedTechIds = ((p as any).technologyIds || [])
            .map((id: string) => techMap.get(id))
            .filter(Boolean) as string[];
          const {
            id: _seedId,
            caseStudy,
            technologyIds,
            categorySlug,
            uxApproach,
            uiApproach,
            liveUrl,
            heroImageUrl,
            href,
            isConcept,
            conceptBadge,
            archetype,
            ...projData
          } = p as any;

          await prisma.project.create({
            data: {
              ...projData,
              categoryId: resolvedCategoryId,
              heroImageId,
              technologies: resolvedTechIds.length
                ? { create: resolvedTechIds.map((tId) => ({ technologyId: tId })) }
                : undefined,
              caseStudy: caseStudy
                ? {
                    create: {
                      summary: caseStudy.summary || '',
                      metrics: caseStudy.metrics,
                      testimonial: caseStudy.testimonial ?? undefined,
                      status: p.status || 'PUBLISHED',
                    },
                  }
                : undefined,
            },
          });
        } catch (itemErr) {
          console.error('Project auto-seed item notice:', p.slug, itemErr);
        }
      }
    } catch (seedErr) {
      console.error('Project auto-seed notice:', seedErr);
    }
  }

  /**
   * List projects with filtering, search, and pagination
   */
  static async list(options: ProjectFilterOptions = {}) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(100, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    if (await isDatabaseReachable()) {
      try {
        await this.autoSeedIfEmpty();

        const where: Record<string, any> = { deletedAt: null };

        if (options.status) {
          where.status = options.status;
        }
        if (options.isFeatured !== undefined) {
          where.isFeatured = options.isFeatured;
        }
        if (options.categoryId) {
          where.categoryId = options.categoryId;
        }
        if (options.categorySlug) {
          where.category = { slug: options.categorySlug };
        }
        if (options.search) {
          where.OR = [
            { title: { contains: options.search, mode: 'insensitive' } },
            { shortDescription: { contains: options.search, mode: 'insensitive' } },
            { slug: { contains: options.search, mode: 'insensitive' } },
          ];
        }

        const [total, projects] = await Promise.all([
          prisma.project.count({ where }),
          prisma.project.findMany({
            where,
            skip,
            take: limit,
            orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
            include: {
              category: true,
              caseStudy: true,
              heroImage: true,
              technologies: { include: { technology: true } },
              gallery: { include: { mediaAsset: true }, orderBy: { displayOrder: 'asc' } },
            },
          }),
        ]);

        if (total > 0 || projects.length > 0) {
          return {
            items: projects,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          };
        }
      } catch (dbErr) {
        console.warn('Database error in ProjectService.list, falling back to seed data:', dbErr);
      }
    }

    // Fallback on offline or unreachable DB
    let filtered = [...INITIAL_SEED_DATA.projects];
    if (options.status) {
      filtered = filtered.filter((p) => p.status === options.status);
    }
    if (options.isFeatured !== undefined) {
      filtered = filtered.filter((p) => p.isFeatured === options.isFeatured);
    }
    if (options.categoryId) {
      filtered = filtered.filter((p) => p.categoryId === options.categoryId);
    }
    if (options.categorySlug) {
      filtered = filtered.filter((p) => (p as any).categorySlug === options.categorySlug);
    }
    if (options.search) {
      const q = options.search.toLowerCase();
      filtered = filtered.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.shortDescription.toLowerCase().includes(q) ||
          p.slug.toLowerCase().includes(q)
      );
    }

    const total = filtered.length;
    const paginated = filtered.slice(skip, skip + limit).map((p) => {
      const category = INITIAL_SEED_DATA.projectCategories.find((c) => c.id === p.categoryId) || {
        id: p.categoryId,
        name: (p as any).categorySlug || 'Enterprise Platforms',
        slug: (p as any).categorySlug || 'enterprise-platforms',
      };
      const technologies = ((p as any).technologyIds || [])
        .map((tId: string) => {
          const tech = INITIAL_SEED_DATA.technologies.find((t) => t.id === tId);
          return tech ? { technology: tech } : null;
        })
        .filter(Boolean);

      return {
        ...p,
        category,
        technologies,
      };
    });

    return {
      items: paginated,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Get single project by ID or Slug
   */
  static async getById(id: string) {
    if (await isDatabaseReachable()) {
      try {
        const p = await prisma.project.findFirst({
          where: { id, deletedAt: null },
          include: {
            category: true,
            caseStudy: true,
            heroImage: true,
            technologies: { include: { technology: true } },
            gallery: { include: { mediaAsset: true }, orderBy: { displayOrder: 'asc' } },
          },
        });
        if (p) return p;
      } catch {}
    }

    const fallback = INITIAL_SEED_DATA.projects.find((p) => p.id === id);
    if (!fallback) return null;
    const category = INITIAL_SEED_DATA.projectCategories.find((c) => c.id === fallback.categoryId);
    const technologies = ((fallback as any).technologyIds || [])
      .map((tId: string) => ({
        technology: INITIAL_SEED_DATA.technologies.find((t) => t.id === tId),
      }))
      .filter((t: any) => Boolean(t.technology));
    return {
      ...fallback,
      category,
      technologies,
    };
  }

  static async getBySlug(slug: string) {
    if (await isDatabaseReachable()) {
      try {
        const p = await prisma.project.findFirst({
          where: { slug, deletedAt: null },
          include: {
            category: true,
            caseStudy: true,
            heroImage: true,
            technologies: { include: { technology: true } },
            gallery: { include: { mediaAsset: true }, orderBy: { displayOrder: 'asc' } },
          },
        });
        if (p) return p;
      } catch {}
    }

    const fallback = INITIAL_SEED_DATA.projects.find((p) => p.slug === slug);
    if (!fallback) return null;
    const category = INITIAL_SEED_DATA.projectCategories.find((c) => c.id === fallback.categoryId);
    const technologies = ((fallback as any).technologyIds || [])
      .map((tId: string) => ({
        technology: INITIAL_SEED_DATA.technologies.find((t) => t.id === tId),
      }))
      .filter((t: any) => Boolean(t.technology));
    return {
      ...fallback,
      category,
      technologies,
    };
  }

  /**
   * Create a new project with relations
   */
  static async create(data: {
    title: string;
    slug: string;
    shortDescription: string;
    fullDescription: string;
    categoryId: string;
    clientName?: string | null;
    clientVisibility?: boolean;
    projectType: string;
    heroImageId?: string | null;
    challenge?: string | null;
    strategy?: string | null;
    designApproach?: string | null;
    architecture?: string | null;
    development?: string | null;
    infrastructure?: string | null;
    results?: string | null;
    seoTitle?: string | null;
    seoDescription?: string | null;
    seoKeywords?: string[];
    isFeatured?: boolean;
    status?: PublicationStatus;
    displayOrder?: number;
    technologyIds?: string[];
    caseStudy?: {
      summary?: string;
      metrics?: any;
      testimonial?: any;
    } | null;
    userId?: string;
  }) {
    // 1. Verify slug uniqueness
    const existing = await prisma.project.findUnique({ where: { slug: data.slug } });
    if (existing) {
      throw new Error(`A project with slug "${data.slug}" already exists`);
    }

    const { technologyIds, caseStudy, userId, uxApproach, uiApproach, ...rawProjectData } = data as any;
    
    // Ensure heroImage exists or set to null
    let heroImageId = rawProjectData.heroImageId || null;
    if (heroImageId) {
      const media = await prisma.mediaAsset.findUnique({ where: { id: heroImageId }, select: { id: true } });
      if (!media) heroImageId = null;
    }

    // Ensure category exists
    let categoryId = data.categoryId;
    const catExists = await prisma.projectCategory.findUnique({ where: { id: categoryId }, select: { id: true } });
    if (!catExists) {
      const firstCat = await prisma.projectCategory.findFirst({ select: { id: true } });
      if (firstCat) categoryId = firstCat.id;
    }

    // Filter and resolve valid technologies (support IDs or custom names)
    let validTechIds: string[] = [];
    if (technologyIds?.length) {
      for (const item of technologyIds) {
        if (!item || typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed) continue;
        const tech = await TechnologyService.findOrCreate({ name: trimmed, userId: data.userId });
        if (tech && !validTechIds.includes(tech.id)) {
          validTechIds.push(tech.id);
        }
      }
    }

    const project = await prisma.project.create({
      data: {
        title: data.title,
        slug: data.slug,
        shortDescription: data.shortDescription,
        fullDescription: data.fullDescription,
        categoryId,
        clientName: data.clientName ?? null,
        clientVisibility: data.clientVisibility ?? false,
        projectType: data.projectType || 'Enterprise Web Platform',
        heroImageId,
        challenge: data.challenge ?? null,
        strategy: data.strategy ?? null,
        designApproach: data.designApproach ?? null,
        architecture: data.architecture ?? null,
        development: data.development ?? null,
        infrastructure: data.infrastructure ?? null,
        results: data.results ?? null,
        seoTitle: data.seoTitle ?? null,
        seoDescription: data.seoDescription ?? null,
        seoKeywords: data.seoKeywords || [],
        isFeatured: data.isFeatured ?? false,
        displayOrder: data.displayOrder ?? 0,
        status: data.status || 'DRAFT',
        technologies: validTechIds.length
          ? {
              create: validTechIds.map((techId: string) => ({ technologyId: techId })),
            }
          : undefined,
        caseStudy: caseStudy
          ? {
              create: {
                summary: caseStudy.summary || '',
                metrics: caseStudy.metrics,
                testimonial: caseStudy.testimonial,
                status: data.status || 'DRAFT',
              },
            }
          : undefined,
      },
      include: {
        category: true,
        caseStudy: true,
        technologies: { include: { technology: true } },
      },
    });

    if (userId) {
      await AuthService.logAudit({
        userId,
        action: 'CREATE',
        entity: 'Project',
        entityId: project.id,
        metadata: { title: project.title, slug: project.slug },
      });
    }

    return project;
  }

  /**
   * Update an existing project
   */
  static async update(
    id: string,
    data: Partial<{
      title: string;
      slug: string;
      shortDescription: string;
      fullDescription: string;
      categoryId: string;
      clientName: string | null;
      clientVisibility: boolean;
      projectType: string | null;
      heroImageId: string | null;
      challenge: string | null;
      strategy: string | null;
      designApproach: string | null;
      architecture: string | null;
      development: string | null;
      infrastructure: string | null;
      results: string | null;
      seoTitle: string | null;
      seoDescription: string | null;
      seoKeywords: string[];
      isFeatured: boolean;
      status: PublicationStatus;
      displayOrder: number;
      technologyIds: string[];
      caseStudy: {
        summary?: string;
        metrics?: any;
        testimonial?: any;
      } | null;
      userId?: string;
    }>
  ) {
    let existing = await prisma.project.findFirst({ where: { id, deletedAt: null } });
    if (!existing && data.slug) {
      existing = await prisma.project.findFirst({ where: { slug: data.slug, deletedAt: null } });
    }
    if (!existing) {
      const seedProj = INITIAL_SEED_DATA.projects.find((p) => p.id === id || (data.slug && p.slug === data.slug));
      if (seedProj) {
        return this.create({
          ...(seedProj as any),
          ...data,
          slug: data.slug || seedProj.slug,
          title: data.title || seedProj.title,
          categoryId: data.categoryId || seedProj.categoryId,
        });
      }
      throw new Error(`Project with ID "${id}" not found`);
    }

    if (data.slug && data.slug !== existing.slug) {
      const duplicate = await prisma.project.findUnique({ where: { slug: data.slug } });
      if (duplicate && duplicate.id !== id) {
        throw new Error(`A project with slug "${data.slug}" already exists`);
      }
    }

    const { technologyIds, caseStudy, userId, uxApproach, uiApproach, ...updateData } = data as any;

    // Handle technology relation re-linking if technologyIds provided
    if (technologyIds !== undefined) {
      await prisma.projectTechnology.deleteMany({ where: { projectId: id } });
      if (technologyIds.length > 0) {
        const validIds: string[] = [];
        for (const item of technologyIds) {
          if (!item || typeof item !== 'string') continue;
          const trimmed = item.trim();
          if (!trimmed) continue;
          const tech = await TechnologyService.findOrCreate({ name: trimmed, userId });
          if (tech && !validIds.includes(tech.id)) {
            validIds.push(tech.id);
          }
        }
        if (validIds.length > 0) {
          await prisma.projectTechnology.createMany({
            data: validIds.map((tId: string) => ({ projectId: id, technologyId: tId })),
            skipDuplicates: true,
          });
        }
      }
    }

    // Handle case study update
    if (caseStudy) {
      await prisma.caseStudy.upsert({
        where: { projectId: id },
        create: {
          projectId: id,
          summary: caseStudy.summary || '',
          metrics: caseStudy.metrics,
          testimonial: caseStudy.testimonial,
          status: data.status || existing.status,
        },
        update: {
          summary: caseStudy.summary || undefined,
          metrics: caseStudy.metrics,
          testimonial: caseStudy.testimonial,
        },
      });
    }

    // Filter only valid scalar fields on the Project model
    const allowedScalarFields = [
      'title',
      'slug',
      'shortDescription',
      'fullDescription',
      'categoryId',
      'clientName',
      'clientVisibility',
      'projectType',
      'heroImageId',
      'challenge',
      'strategy',
      'designApproach',
      'architecture',
      'development',
      'infrastructure',
      'results',
      'seoTitle',
      'seoDescription',
      'seoKeywords',
      'isFeatured',
      'status',
      'displayOrder',
    ];

    const safeUpdateData: Record<string, any> = {};
    for (const field of allowedScalarFields) {
      if (updateData[field] !== undefined) {
        safeUpdateData[field] = updateData[field];
      }
    }

    if (safeUpdateData.heroImageId === '') {
      safeUpdateData.heroImageId = null;
    } else if (safeUpdateData.heroImageId) {
      const media = await prisma.mediaAsset.findUnique({
        where: { id: safeUpdateData.heroImageId },
        select: { id: true },
      });
      if (!media) safeUpdateData.heroImageId = null;
    }

    if (safeUpdateData.categoryId) {
      const cat = await prisma.projectCategory.findUnique({
        where: { id: safeUpdateData.categoryId },
        select: { id: true },
      });
      if (!cat) {
        delete safeUpdateData.categoryId;
      }
    }

    const updated = await prisma.project.update({
      where: { id },
      data: safeUpdateData,
      include: {
        category: true,
        caseStudy: true,
        technologies: { include: { technology: true } },
      },
    });

    if (userId) {
      await AuthService.logAudit({
        userId,
        action: 'UPDATE',
        entity: 'Project',
        entityId: id,
        metadata: updateData,
      });
    }

    return updated;
  }

  /**
   * Toggles publication status
   */
  static async setStatus(id: string, status: PublicationStatus, userId?: string) {
    const updated = await prisma.project.update({
      where: { id },
      data: { status },
    });

    if (userId) {
      await AuthService.logAudit({
        userId,
        action: status === 'PUBLISHED' ? 'PUBLISH' : 'UNPUBLISH',
        entity: 'Project',
        entityId: id,
        metadata: { status },
      });
    }

    return updated;
  }

  /**
   * Toggles featured status
   */
  static async setFeatured(id: string, isFeatured: boolean, userId?: string) {
    const updated = await prisma.project.update({
      where: { id },
      data: { isFeatured },
    });

    if (userId) {
      await AuthService.logAudit({
        userId,
        action: isFeatured ? 'FEATURE' : 'UNFEATURE',
        entity: 'Project',
        entityId: id,
        metadata: { isFeatured },
      });
    }

    return updated;
  }

  /**
   * Batch updates display ordering
   */
  static async reorder(items: Array<{ id: string; displayOrder: number }>, userId?: string) {
    const operations = items.map((item) =>
      prisma.project.update({
        where: { id: item.id },
        data: { displayOrder: item.displayOrder },
      })
    );

    const result = await prisma.$transaction(operations);

    if (userId) {
      await AuthService.logAudit({
        userId,
        action: 'REORDER',
        entity: 'Project',
        entityId: 'batch',
        metadata: { count: items.length },
      });
    }

    return result;
  }

  /**
   * Soft deletes a project
   */
  static async softDelete(id: string, userId?: string) {
    const updated = await prisma.project.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        status: 'ARCHIVED',
      },
    });

    if (userId) {
      await AuthService.logAudit({
        userId,
        action: 'DELETE',
        entity: 'Project',
        entityId: id,
        metadata: { title: updated.title },
      });
    }

    return updated;
  }
}
