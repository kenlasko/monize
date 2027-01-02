import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Get,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  Request,
} from "@nestjs/common";
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import { ParseUUIDPipe } from "@nestjs/common";
import { ImportService } from "./import.service";
import { QifImportJobService } from "./qif-import-job.service";
import {
  ParseQifDto,
  ImportQifDto,
  ImportQifMultiAccountDto,
  ParseOfxDto,
  ImportOfxDto,
  ParseCsvHeadersDto,
  ParseCsvDto,
  ImportCsvDto,
  CreateColumnMappingDto,
  UpdateColumnMappingDto,
  ParsedQifResponseDto,
  ParsedQifMultiAccountResponseDto,
  ImportResultDto,
  CsvHeadersResponseDto,
  ColumnMappingResponseDto,
  ImportDuplicatesResponseDto,
  QifImportJobDto,
} from "./dto/import.dto";
import { ParsedOfxResponseDto } from "./dto/import-source.dto";
import { AllowPat, PatScope } from "../auth/pat-access/pat-access.decorator";

@ApiTags("Import")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"))
@AllowPat()
@Controller("import")
export class ImportController {
  constructor(
    private readonly importService: ImportService,
    private readonly qifJobs: QifImportJobService,
  ) {}

  // --- QIF ---

  @Post("qif/parse")
  @PatScope("read")
  @ApiOperation({ summary: "Parse a QIF file and return metadata for mapping" })
  @ApiResponse({
    status: 200,
    description: "QIF file parsed successfully",
    type: ParsedQifResponseDto,
  })
  async parseQif(
    @Request() req,
    @Body() dto: ParseQifDto,
  ): Promise<ParsedQifResponseDto> {
    return this.importService.parseQifFile(req.user.id, dto.content);
  }

  @Post("qif")
  @ApiOperation({ summary: "Import transactions from a QIF file" })
  @ApiResponse({
    status: 201,
    description: "Transactions imported successfully",
    type: ImportResultDto,
  })
  async importQif(
    @Request() req,
    @Body() dto: ImportQifDto,
  ): Promise<ImportResultDto> {
    return this.importService.importQifFile(req.user.id, dto);
  }

  @Post("qif/duplicates")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "List the rows of a QIF import that look like transactions already in the account, without importing anything",
  })
  @ApiResponse({
    status: 200,
    description:
      "The possible duplicates, each with the transaction it looks like",
    type: ImportDuplicatesResponseDto,
  })
  async findQifDuplicates(
    @Request() req,
    @Body() dto: ImportQifDto,
  ): Promise<ImportDuplicatesResponseDto> {
    return this.importService.findQifDuplicates(req.user.id, dto);
  }

  // --- Multi-account QIF ---

  @Post("qif/multi-account/parse")
  @PatScope("read")
  @ApiOperation({
    summary:
      "Parse a multi-account QIF file and return accounts, categories, and metadata",
  })
  @ApiResponse({
    status: 200,
    description: "Multi-account QIF file parsed successfully",
    type: ParsedQifMultiAccountResponseDto,
  })
  async parseQifMultiAccount(
    @Request() req,
    @Body() dto: ParseQifDto,
  ): Promise<ParsedQifMultiAccountResponseDto> {
    return this.importService.parseQifMultiAccountFile(
      req.user.id,
      dto.content,
    );
  }

  @Post("qif/multi-account")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      "Start importing a multi-account QIF file in the background: auto-creates categories, accounts, and transactions",
  })
  @ApiResponse({
    status: 202,
    description:
      "The import has started; poll GET /import/qif/jobs/{id} for its progress and result",
    type: QifImportJobDto,
  })
  @ApiResponse({
    status: 400,
    description:
      "Not a readable multi-account QIF file, or an account has no type; nothing was started",
  })
  @ApiResponse({
    status: 409,
    description:
      "An import is already running, or these exact contents were already imported (errorCode `qifAlreadyImported`; send importAgain to import them again)",
  })
  async importQifMultiAccount(
    @Request() req,
    @Body() dto: ImportQifMultiAccountDto,
  ): Promise<QifImportJobDto> {
    return this.qifJobs.start(req.user.id, dto);
  }

  @Get("qif/jobs/:id")
  @ApiOperation({ summary: "Poll a multi-account QIF import job" })
  @ApiResponse({ status: 200, type: QifImportJobDto })
  @ApiResponse({ status: 404, description: "No such job for this user" })
  async findQifJob(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<QifImportJobDto> {
    return this.qifJobs.findJob(req.user.id, id);
  }

  // --- OFX ---

  @Post("ofx/parse")
  @PatScope("read")
  @ApiOperation({
    summary: "Parse an OFX file and return metadata for mapping",
  })
  @ApiResponse({
    status: 200,
    description: "OFX file parsed successfully",
    type: ParsedOfxResponseDto,
  })
  async parseOfx(
    @Request() req,
    @Body() dto: ParseOfxDto,
  ): Promise<ParsedOfxResponseDto> {
    return this.importService.parseOfxFile(req.user.id, dto.content);
  }

  @Post("ofx")
  @ApiOperation({ summary: "Import transactions from an OFX file" })
  @ApiResponse({
    status: 201,
    description: "Transactions imported successfully",
    type: ImportResultDto,
  })
  async importOfx(
    @Request() req,
    @Body() dto: ImportOfxDto,
  ): Promise<ImportResultDto> {
    return this.importService.importOfxFile(req.user.id, dto);
  }

  @Post("ofx/duplicates")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "List the rows of a OFX import that look like transactions already in the account, without importing anything",
  })
  @ApiResponse({
    status: 200,
    description:
      "The possible duplicates, each with the transaction it looks like",
    type: ImportDuplicatesResponseDto,
  })
  async findOfxDuplicates(
    @Request() req,
    @Body() dto: ImportOfxDto,
  ): Promise<ImportDuplicatesResponseDto> {
    return this.importService.findOfxDuplicates(req.user.id, dto);
  }

  @Delete("source-accounts/:id")
  @ApiOperation({
    summary:
      "Forget which account a bank account's OFX statements go to (rememberedSources in the parse answer)",
  })
  @ApiResponse({ status: 200, description: "Remembered account forgotten" })
  @ApiResponse({ status: 404, description: "Remembered account not found" })
  async forgetSourceAccount(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.importService.forgetSourceAccount(req.user.id, id);
  }

  // --- CSV ---

  @Post("csv/headers")
  @PatScope("read")
  @ApiOperation({
    summary: "Parse CSV headers and return sample data for column mapping",
  })
  @ApiResponse({
    status: 200,
    description: "CSV headers parsed successfully",
    type: CsvHeadersResponseDto,
  })
  async parseCsvHeaders(
    @Request() req,
    @Body() dto: ParseCsvHeadersDto,
  ): Promise<CsvHeadersResponseDto> {
    return this.importService.parseCsvHeaders(
      req.user.id,
      dto.content,
      dto.delimiter,
    );
  }

  @Post("csv/parse")
  @PatScope("read")
  @ApiOperation({
    summary: "Parse a CSV file with column mapping and return metadata",
  })
  @ApiResponse({
    status: 200,
    description: "CSV file parsed successfully",
    type: ParsedQifResponseDto,
  })
  async parseCsv(
    @Request() req,
    @Body() dto: ParseCsvDto,
  ): Promise<ParsedQifResponseDto> {
    return this.importService.parseCsvFile(
      req.user.id,
      dto.content,
      dto.columnMapping as any,
      dto.transferRules as any,
    );
  }

  @Post("csv")
  @ApiOperation({ summary: "Import transactions from a CSV file" })
  @ApiResponse({
    status: 201,
    description: "Transactions imported successfully",
    type: ImportResultDto,
  })
  async importCsv(
    @Request() req,
    @Body() dto: ImportCsvDto,
  ): Promise<ImportResultDto> {
    return this.importService.importCsvFile(req.user.id, dto);
  }

  @Post("csv/duplicates")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "List the rows of a CSV import that look like transactions already in the account, without importing anything",
  })
  @ApiResponse({
    status: 200,
    description:
      "The possible duplicates, each with the transaction it looks like",
    type: ImportDuplicatesResponseDto,
  })
  async findCsvDuplicates(
    @Request() req,
    @Body() dto: ImportCsvDto,
  ): Promise<ImportDuplicatesResponseDto> {
    return this.importService.findCsvDuplicates(req.user.id, dto);
  }

  // --- Column Mappings CRUD ---

  @Get("column-mappings")
  @ApiOperation({ summary: "Get all saved CSV column mappings" })
  @ApiResponse({
    status: 200,
    description: "Column mappings retrieved",
    type: [ColumnMappingResponseDto],
  })
  async getColumnMappings(@Request() req): Promise<ColumnMappingResponseDto[]> {
    return this.importService.getColumnMappings(req.user.id);
  }

  @Post("column-mappings")
  @ApiOperation({ summary: "Save a CSV column mapping" })
  @ApiResponse({
    status: 201,
    description: "Column mapping saved",
    type: ColumnMappingResponseDto,
  })
  async createColumnMapping(
    @Request() req,
    @Body() dto: CreateColumnMappingDto,
  ): Promise<ColumnMappingResponseDto> {
    return this.importService.createColumnMapping(req.user.id, dto);
  }

  @Put("column-mappings/:id")
  @ApiOperation({ summary: "Update a saved CSV column mapping" })
  @ApiResponse({
    status: 200,
    description: "Column mapping updated",
    type: ColumnMappingResponseDto,
  })
  async updateColumnMapping(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateColumnMappingDto,
  ): Promise<ColumnMappingResponseDto> {
    return this.importService.updateColumnMapping(req.user.id, id, dto);
  }

  @Delete("column-mappings/:id")
  @ApiOperation({ summary: "Delete a saved CSV column mapping" })
  @ApiResponse({ status: 200, description: "Column mapping deleted" })
  async deleteColumnMapping(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.importService.deleteColumnMapping(req.user.id, id);
  }
}
