import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { DRIZZLE } from '../db/drizzle.provider';
import type { DbClient } from '../db/drizzle.provider';
import { attributeOptions } from '../db/schema/attributes.schema';
import {
  brands,
  modelSubcategoryLinks,
  models,
} from '../db/schema/brands.schema';
import { subcategories } from '../db/schema/categories.schema';
import { productSpecs } from '../db/schema/products.schema';
import type {
  NewProductSpec,
  ProductSpecFamily,
  ProductSpecGroup,
} from '../db/schema/products.schema';
import { escapeLike } from '../utils/like-term';
import type { CreateProductDto } from './dto/create-product.dto';
import type { QueryProductsDto } from './dto/query-products.dto';
import type { UpdateProductDto } from './dto/update-product.dto';
import {
  getFamilyForSubcategorySlug,
  getProductSpecTemplate,
  groupSignature,
  isTemplateGroup,
} from './spec-templates';
import type { ProductSpecTemplate } from './spec-templates';

/** Mirrors the listing keyword search's cap — enough words, bounded work. */
const MAX_SEARCH_TOKENS = 5;

/** What a listing detail embeds: just enough to render the specs link. */
export interface ProductRef {
  modelId: string;
  brandSlug: string;
  brandName: string;
  modelSlug: string;
  modelName: string;
}

/** Search result / picker row. */
export interface PublicProductSummary extends ProductRef {
  id: string;
  brandId: string;
  image: string | null;
}

/** Full public spec page. */
export interface PublicProduct extends PublicProductSummary {
  family: ProductSpecFamily;
  /** Staff-uploaded gallery images in display order; empty falls back. */
  images: string[];
  specGroups: ProductSpecGroup[];
  /** Powertrain tag for vehicle families; null elsewhere or when unset. */
  engineType: string | null;
  /** Staff source link; rendered at the bottom of the page when present. */
  referenceUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Admin rows carry the same shape as the public page. */
export type AdminProduct = PublicProduct;

const detailFields = {
  id: productSpecs.id,
  modelId: productSpecs.modelId,
  family: productSpecs.family,
  brandId: brands.id,
  brandSlug: brands.slug,
  brandName: brands.name,
  modelSlug: models.slug,
  modelName: models.name,
  // The first gallery image is the cover; the model image is the fallback.
  image: sql<
    string | null
  >`coalesce(${productSpecs.images}->>0, ${models.image})`,
  images: productSpecs.images,
  specGroups: productSpecs.specGroups,
  engineType: productSpecs.engineType,
  referenceUrl: productSpecs.referenceUrl,
  createdAt: productSpecs.createdAt,
  updatedAt: productSpecs.updatedAt,
};

@Injectable()
export class ProductsService {
  constructor(@Inject(DRIZZLE) private readonly db: DbClient) {}

  /**
   * A page is visible to the public (and attachable from the post form) only
   * while both catalogue rows are active — a deactivated brand/model must
   * disappear from search instead of advertising itself. Every saved spec
   * page is public now that draft/publish state is gone.
   */
  private visibility(): SQL[] {
    return [eq(models.isActive, true), eq(brands.isActive, true)];
  }

  async list(query: QueryProductsDto = {}): Promise<PublicProductSummary[]> {
    const conditions = this.visibility();
    if (query.family) {
      conditions.push(eq(productSpecs.family, query.family));
    }
    const q = query.q?.trim();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_TOKENS);
      for (const token of tokens) {
        const term = `${escapeLike(token)}%`;
        conditions.push(
          or(
            ilike(brands.name, term),
            ilike(brands.slug, term),
            ilike(models.name, term),
            ilike(models.slug, term),
          )!,
        );
      }
    }

    return this.db
      .select({
        id: productSpecs.id,
        modelId: productSpecs.modelId,
        brandId: brands.id,
        brandSlug: brands.slug,
        brandName: brands.name,
        modelSlug: models.slug,
        modelName: models.name,
        image: sql<
          string | null
        >`coalesce(${productSpecs.images}->>0, ${models.image})`,
      })
      .from(productSpecs)
      .innerJoin(models, eq(models.id, productSpecs.modelId))
      .innerJoin(brands, eq(brands.id, models.brandId))
      .where(and(...conditions))
      .orderBy(asc(brands.name), asc(models.sortOrder), asc(models.name))
      .limit(query.limit ?? 10);
  }

  async getBySlug(
    brandSlug: string,
    modelSlug: string,
  ): Promise<PublicProduct> {
    const [row] = await this.db
      .select(detailFields)
      .from(productSpecs)
      .innerJoin(models, eq(models.id, productSpecs.modelId))
      .innerJoin(brands, eq(brands.id, models.brandId))
      .where(
        and(
          eq(brands.slug, brandSlug),
          eq(models.slug, modelSlug),
          ...this.visibility(),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Product not found');
    return row;
  }

  async listAdmin(family?: ProductSpecFamily): Promise<AdminProduct[]> {
    return this.db
      .select(detailFields)
      .from(productSpecs)
      .innerJoin(models, eq(models.id, productSpecs.modelId))
      .innerJoin(brands, eq(brands.id, models.brandId))
      .where(family ? eq(productSpecs.family, family) : undefined)
      .orderBy(asc(brands.name), asc(models.sortOrder), asc(models.name));
  }

  async createAdmin(dto: CreateProductDto): Promise<AdminProduct> {
    const images = this.normalizeImages(dto.images);
    const template = getProductSpecTemplate(dto.family);
    const specGroups = this.normalizeGroups(dto.specGroups);
    this.assertTemplateGroups(template, specGroups, []);
    await this.assertModelInFamily(dto.modelId, template);
    const engineType = await this.resolveEngineType(dto.family, dto.engineType);

    let id: string;
    try {
      const [row] = await this.db
        .insert(productSpecs)
        .values({
          modelId: dto.modelId,
          family: dto.family,
          images,
          specGroups,
          engineType,
          referenceUrl: dto.referenceUrl?.trim() || null,
        })
        .returning({ id: productSpecs.id });
      id = row.id;
    } catch (err) {
      this.mapWriteError(err);
    }
    return this.getAdminOne(id!);
  }

  async updateAdmin(id: string, dto: UpdateProductDto): Promise<AdminProduct> {
    const images =
      dto.images !== undefined ? this.normalizeImages(dto.images) : undefined;
    const [existing] = await this.db
      .select({
        id: productSpecs.id,
        family: productSpecs.family,
        specGroups: productSpecs.specGroups,
      })
      .from(productSpecs)
      .where(eq(productSpecs.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException('Product spec not found');

    const patch: Partial<NewProductSpec> = {};
    if (dto.specGroups !== undefined) {
      const specGroups = this.normalizeGroups(dto.specGroups);
      this.assertTemplateGroups(
        getProductSpecTemplate(existing.family),
        specGroups,
        existing.specGroups,
      );
      patch.specGroups = specGroups;
    }
    if (images !== undefined) {
      patch.images = images;
    }
    if (dto.engineType !== undefined) {
      patch.engineType = await this.resolveEngineType(
        existing.family,
        dto.engineType,
      );
    }
    if (dto.referenceUrl !== undefined) {
      patch.referenceUrl = dto.referenceUrl?.trim() || null;
    }

    if (Object.keys(patch).length > 0) {
      await this.db
        .update(productSpecs)
        .set(patch)
        .where(eq(productSpecs.id, id));
    }
    return this.getAdminOne(id);
  }

  /** The family template the admin form renders (static, code-owned). */
  getTemplate(family: string): ProductSpecTemplate {
    return getProductSpecTemplate(family as ProductSpecFamily);
  }

  /**
   * Validate and normalize the vehicle powertrain tag against the same
   * `enginetypes` lookup the listing form uses, so a spec page and an ad can
   * never spell "Petrol" two ways. Null/empty clears the tag.
   */
  private async resolveEngineType(
    family: ProductSpecFamily,
    engineType: string | null | undefined,
  ): Promise<string | null> {
    const value = engineType?.trim();
    if (!value) return null;
    if (family !== 'car' && family !== 'motorcycle') {
      throw new BadRequestException(
        'engineType only applies to car and motorcycle spec pages',
      );
    }

    const [option] = await this.db
      .select({ name: attributeOptions.name })
      .from(attributeOptions)
      .where(
        and(
          eq(attributeOptions.type, 'enginetypes'),
          or(
            eq(attributeOptions.name, value),
            eq(attributeOptions.slug, value.toLowerCase()),
          ),
        ),
      )
      .limit(1);
    if (!option) {
      throw new BadRequestException('engineType must be an engine type option');
    }
    return option.name;
  }

  async removeAdmin(id: string): Promise<{ id: string }> {
    const [row] = await this.db
      .delete(productSpecs)
      .where(eq(productSpecs.id, id))
      .returning({ id: productSpecs.id });
    if (!row) throw new NotFoundException('Product spec not found');
    return row;
  }

  /**
   * Listing create/update gate: a listing may only point at a page the public
   * can actually open. Called before the write; a catalogue deactivation in
   * between hides the link, never corrupts the row.
   */
  async assertSpecPage(modelId: string, subcategoryId?: string): Promise<void> {
    const [row] = await this.db
      .select({ id: productSpecs.id, family: productSpecs.family })
      .from(productSpecs)
      .innerJoin(models, eq(models.id, productSpecs.modelId))
      .innerJoin(brands, eq(brands.id, models.brandId))
      .where(and(eq(productSpecs.modelId, modelId), ...this.visibility()))
      .limit(1);
    if (!row) {
      throw new BadRequestException(
        'productModelId must reference an existing product spec',
      );
    }
    if (!subcategoryId) return;

    const [subcategory] = await this.db
      .select({ slug: subcategories.slug })
      .from(subcategories)
      .where(eq(subcategories.id, subcategoryId))
      .limit(1);
    if (!subcategory) return;

    const family = getFamilyForSubcategorySlug(subcategory.slug);
    if (family && row.family !== family) {
      throw new BadRequestException(
        'productModelId must reference a spec page from the same family as the listing subcategory',
      );
    }
  }

  /** Detail-page embed: null when unlinked, missing or catalogue-inactive. */
  async getRefByModelId(modelId: string): Promise<ProductRef | null> {
    const [row] = await this.db
      .select({
        modelId: productSpecs.modelId,
        brandSlug: brands.slug,
        brandName: brands.name,
        modelSlug: models.slug,
        modelName: models.name,
      })
      .from(productSpecs)
      .innerJoin(models, eq(models.id, productSpecs.modelId))
      .innerJoin(brands, eq(brands.id, models.brandId))
      .where(and(eq(productSpecs.modelId, modelId), ...this.visibility()))
      .limit(1);
    return row ?? null;
  }

  private async getAdminOne(id: string): Promise<AdminProduct> {
    const [row] = await this.db
      .select(detailFields)
      .from(productSpecs)
      .innerJoin(models, eq(models.id, productSpecs.modelId))
      .innerJoin(brands, eq(brands.id, models.brandId))
      .where(eq(productSpecs.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('Product spec not found');
    return row;
  }

  /**
   * Trim, drop blanks and duplicates, and enforce the five-image cap before
   * the row write. The column check is the last line of defence; this gives
   * the admin a useful error instead of a raw constraint violation.
   */
  private normalizeImages(images: string[] | undefined): string[] {
    const normalized = (images ?? [])
      .map((image) => image.trim())
      .filter((image) => image.length > 0);
    const unique = [...new Set(normalized)];
    if (unique.length > 5) {
      throw new BadRequestException('A product spec can have at most 5 images');
    }
    return unique;
  }

  private normalizeGroups(groups: ProductSpecGroup[]): ProductSpecGroup[] {
    const normalized = groups.map((group) => ({
      title: group.title.trim(),
      rows: group.rows.map((row) => ({
        label: row.label.trim(),
        value: row.value.trim(),
      })),
    }));
    const hasEmpty = normalized.some(
      (group) =>
        !group.title || group.rows.some((row) => !row.label || !row.value),
    );
    if (hasEmpty) {
      throw new BadRequestException(
        'Spec titles, labels and values cannot be empty',
      );
    }
    return normalized;
  }

  /**
   * New groups must be template sections. An update may also keep groups
   * already stored on the row (grandfathered legacy content), matched by the
   * exact title + label signature so a legacy section can never be silently
   * rewritten into a template one.
   */
  private assertTemplateGroups(
    template: ProductSpecTemplate,
    groups: ProductSpecGroup[],
    legacy: ProductSpecGroup[],
  ): void {
    // Freeform families (Cars, Motorcycles) accept any group/row.
    if (template.mode === 'freeform') return;

    const legacySignatures = new Set(legacy.map(groupSignature));
    const templateTitles = new Set<string>();
    for (const group of groups) {
      if (isTemplateGroup(template.family, group)) {
        if (templateTitles.has(group.title)) {
          throw new BadRequestException('INVALID_SPEC_SECTION');
        }
        templateTitles.add(group.title);
        continue;
      }
      if (legacySignatures.has(groupSignature(group))) continue;
      throw new BadRequestException('INVALID_SPEC_SECTION');
    }
  }

  /** The model must belong to the family's listing subcategory. */
  private async assertModelInFamily(
    modelId: string,
    template: ProductSpecTemplate,
  ): Promise<void> {
    const [link] = await this.db
      .select({ modelId: modelSubcategoryLinks.modelId })
      .from(modelSubcategoryLinks)
      .innerJoin(
        subcategories,
        eq(subcategories.id, modelSubcategoryLinks.subcategoryId),
      )
      .where(
        and(
          eq(modelSubcategoryLinks.modelId, modelId),
          eq(subcategories.slug, template.subcategorySlug),
        ),
      )
      .limit(1);
    if (!link) {
      throw new BadRequestException(
        `Model is not linked to the ${template.label} category`,
      );
    }
  }

  /** Drizzle surfaces the pg error code; map the two we can act on. */
  private mapWriteError(err: unknown): never {
    if (err instanceof HttpException) throw err;
    const code = (err as { code?: string }).code;
    if (code === '23505') {
      throw new ConflictException(
        'A product spec already exists for this model',
      );
    }
    if (code === '23503') {
      throw new BadRequestException('modelId does not exist');
    }
    throw err;
  }
}
